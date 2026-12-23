import { desc, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { GET as getCommands } from "@/app/api/v1/commands/route";
import { DELETE, GET, POST } from "@/app/api/v1/mcp/route";
import { db } from "@/db";
import type { apiKeyEndpointStat } from "@/db/schema/api-keys";
import { apiAuditEvent, apiKey } from "@/db/schema/api-keys";
import { member, memberEmail, memberHrNote } from "@/db/schema/members";
import { project, team, teamMember } from "@/db/schema/projects";
import { roleAssignment, roleDefinition } from "@/db/schema/roles";
import { WRITE_COMMANDS } from "@/lib/api/commands";
import type { MemberStatus } from "@/lib/schemas/members";

import { createTestMember } from "./access-helpers";
import { createTestApiKey } from "./api-helpers";
import {
  createMemberWithoutGrants,
  getAdminMemberId,
  resetMembersAndSections,
} from "./helpers";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const READ_TOOL_NAMES = [
  "get_board_term",
  "get_member",
  "get_project",
  "get_reference_data",
  "get_section",
  "list_projects",
  "search_members",
];

interface RpcResponse {
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

interface ToolResult {
  isError?: boolean;
  content: { type: string; text: string }[];
  structuredContent: Record<string, unknown>;
}

let sections: Record<string, string>;
let adminId: string;
let readSecret: string;
let writeSecret: string;

async function reset() {
  await db.delete(apiAuditEvent);
  await db.delete(apiKey);
  await db.delete(project);
  sections = await resetMembersAndSections(["Backend", "Frontend"]);
  adminId = await getAdminMemberId();
  readSecret = await createTestApiKey(adminId, "read");
  writeSecret = await createTestApiKey(adminId, "write");
}

function mcpRequest(
  secret: string | undefined,
  body: unknown,
  {
    headers = {},
    method = "POST",
  }: RequestInit & { headers?: HeadersInit } = {},
) {
  return new Request("http://localhost/api/v1/mcp", {
    method,
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(secret === undefined ? {} : { authorization: `Bearer ${secret}` }),
      ...(headers as Record<string, string>),
    },
    body: method === "POST" ? JSON.stringify(body) : undefined,
  });
}

/** The 2025 transport may answer with a one-event stream. */
async function readRpc(response: Response): Promise<RpcResponse> {
  const text = await response.text();
  const data = /^data: (.+)$/mu.exec(text);
  return JSON.parse(data?.[1] ?? text) as RpcResponse;
}

async function rpc(
  secret: string,
  method: string,
  parameters: Record<string, unknown> = {},
): Promise<RpcResponse> {
  const response = await POST(
    mcpRequest(
      secret,
      { jsonrpc: "2.0", id: 1, method, params: parameters },
      { headers: { "mcp-protocol-version": "2025-06-18" } },
    ),
  );
  expect(response.status).toBe(200);
  return readRpc(response);
}

async function callTool(
  secret: string,
  name: string,
  input: Record<string, unknown> = {},
): Promise<ToolResult> {
  const { result, error } = await rpc(secret, "tools/call", {
    name,
    arguments: input,
  });
  expect(error).toBeUndefined();
  const toolResult = result as unknown as ToolResult;
  expect(JSON.parse(toolResult.content[0].text)).toEqual(
    toolResult.structuredContent,
  );
  return toolResult;
}

async function read(
  secret: string,
  name: string,
  input: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  const { isError, structuredContent } = await callTool(secret, name, input);
  expect(isError).toBeUndefined();
  return structuredContent;
}

async function toolNames(secret: string): Promise<string[]> {
  const { result } = await rpc(secret, "tools/list");
  return (result?.tools as { name: string }[])
    .map(({ name }) => name)
    .toSorted();
}

async function foundNames(input: Record<string, unknown>, secret = readSecret) {
  const { members } = await read(secret, "search_members", input);
  return (members as { fullName: string }[]).map(({ fullName }) => fullName);
}

async function createProjectWithTeam(teamMemberId: string) {
  const [projectRow] = await db
    .insert(project)
    .values({ name: "ToPWR", slug: "topwr", startedAt: new Date(2024, 2, 1) })
    .returning();
  const [teamRow] = await db
    .insert(team)
    .values({ projectId: projectRow.id, name: "Frontend" })
    .returning();
  const role = await db.query.roleDefinition.findFirst({
    where: eq(roleDefinition.scope, "project_team"),
  });
  const [membership] = await db
    .insert(teamMember)
    .values({
      teamId: teamRow.id,
      memberId: teamMemberId,
      roleDefinitionId: role?.id ?? "",
      joinedAt: new Date(2024, 2, 31),
    })
    .returning();
  return { projectRow, teamRow, membership };
}

describe("mCP access", () => {
  beforeEach(reset);

  it("asks for a key and refuses an unknown one", async () => {
    for (const secret of [undefined, "hrk_unknown"]) {
      const response = await POST(
        mcpRequest(secret, { jsonrpc: "2.0", id: 1, method: "tools/list" }),
      );
      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toMatch(/^Bearer/u);
    }
  });

  it("refuses a key without an owner", async () => {
    const response = await POST(
      mcpRequest(await createTestApiKey(null, "write"), {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
      }),
    );
    expect(response.status).toBe(403);
  });

  it("has no sessions to open or close", async () => {
    for (const [method, handler] of [
      ["GET", GET],
      ["DELETE", DELETE],
    ] as const) {
      const response = await handler(
        mcpRequest(readSecret, undefined, { method }),
      );
      expect(response.status).toBe(405);
    }
  });

  it("introduces itself and counts the key's usage", async () => {
    const { result } = await rpc(readSecret, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    expect(result).toMatchObject({
      protocolVersion: "2025-06-18",
      serverInfo: { name: "hrownik" },
    });
    expect(result?.instructions).toContain("get_reference_data");
    expect(await db.query.apiKeyEndpointStat.findFirst()).toMatchObject({
      resource: "mcp",
      requestCount: 1,
    } satisfies Partial<typeof apiKeyEndpointStat.$inferSelect>);
  });

  it("serves the 2026 protocol without a handshake", async () => {
    const version = "2026-07-28";
    const response = await POST(
      mcpRequest(
        readSecret,
        {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "search_members",
            arguments: {},
            _meta: {
              "io.modelcontextprotocol/protocolVersion": version,
              "io.modelcontextprotocol/clientInfo": {
                name: "test",
                version: "1",
              },
              "io.modelcontextprotocol/clientCapabilities": {},
            },
          },
        },
        {
          headers: {
            "mcp-protocol-version": version,
            "mcp-method": "tools/call",
            "mcp-name": "search_members",
          },
        },
      ),
    );
    expect(response.status).toBe(200);
    const { result } = await readRpc(response);
    expect(result).toMatchObject({ structuredContent: { total: 1 } });
  });
});

describe("mCP tools", () => {
  beforeEach(reset);

  it("shows write tools only to write keys", async () => {
    expect(await toolNames(readSecret)).toEqual(READ_TOOL_NAMES);
    expect(await toolNames(writeSecret)).toEqual(
      [
        ...READ_TOOL_NAMES,
        ...WRITE_COMMANDS.map(({ name }) => name),
      ].toSorted(),
    );
  });

  it("describes every tool and marks what it can do", async () => {
    const { result } = await rpc(writeSecret, "tools/list");
    const tools = result?.tools as {
      name: string;
      description: string;
      inputSchema: {
        additionalProperties: boolean;
        properties: Record<string, unknown>;
      };
      annotations: { readOnlyHint: boolean };
    }[];
    for (const tool of tools) {
      const isRead = READ_TOOL_NAMES.includes(tool.name);
      expect(tool.description).not.toBe("");
      expect(tool.annotations.readOnlyHint).toBe(isRead);
      expect(tool.inputSchema.additionalProperties).toBe(false);
      expect("confirmation" in tool.inputSchema.properties).toBe(!isRead);
    }
  });

  it("doesn't let a read key call a write tool by name", async () => {
    const { error } = await rpc(readSecret, "tools/call", {
      name: "create_section",
      arguments: { name: "DevOps" },
    });
    expect(error?.message).toContain("create_section");
    expect(await db.query.section.findMany()).toHaveLength(2);
  });

  it("saves through the same command as REST, audited as MCP", async () => {
    const { isError, structuredContent } = await callTool(
      writeSecret,
      "update_section",
      { sectionId: sections.Backend, description: "Serwery" },
    );
    expect(isError).toBeUndefined();
    expect(structuredContent).toMatchObject({
      status: "saved",
      data: { id: sections.Backend, name: "Backend", description: "Serwery" },
    });
    expect(
      await db.query.apiAuditEvent.findFirst({
        orderBy: desc(apiAuditEvent.createdAt),
      }),
    ).toMatchObject({
      source: "mcp",
      command: "update_section",
      entityId: sections.Backend,
      actorMemberId: adminId,
      changedFields: ["description"],
      outcome: "saved",
    });
  });

  it("explains refusals the way REST does", async () => {
    const invalid = await callTool(writeSecret, "create_section", {
      name: "x",
      color: "red",
    });
    expect(invalid.isError).toBe(true);
    expect(invalid.structuredContent).toMatchObject({ code: "invalid" });

    const weakSecret = await createTestApiKey(
      await createMemberWithoutGrants(),
      "write",
    );
    const forbidden = await callTool(weakSecret, "create_section", {
      name: "DevOps",
    });
    expect(forbidden.isError).toBe(true);
    expect(forbidden.structuredContent).toEqual({
      code: "forbidden",
      error: "Tylko zarząd może tworzyć sekcje.",
    });
    expect(await db.query.section.findMany()).toHaveLength(2);
  });
});

describe("reading through MCP", () => {
  beforeEach(reset);

  it("returns the IDs and options other tools need", async () => {
    expect(await read(readSecret, "get_reference_data")).toMatchObject({
      key: { access: "read" },
      owner: null,
    });
    const reference = await read(writeSecret, "get_reference_data");
    expect(reference).toMatchObject({
      key: { access: "write" },
      owner: { id: adminId },
      sections: [
        { id: sections.Backend, name: "Backend" },
        { id: sections.Frontend, name: "Frontend" },
      ],
    });
    expect(
      (reference.owner as { permissions: string[] }).permissions,
    ).toContain("members:write");
    expect(
      (reference.roles as { scope: string }[]).map(({ scope }) => scope),
    ).toEqual(expect.arrayContaining(["board", "section", "project_team"]));
  });

  it("filters and pages members", async () => {
    const people: [string, MemberStatus, string[]][] = [
      ["Anna Nowak", "active", [sections.Backend]],
      ["Jan Nowak", "inactive", [sections.Backend]],
      ["Ewa 100%_pewna", "new", [sections.Frontend]],
    ];
    const ids: string[] = [];
    for (const [name, status, sectionIds] of people) {
      ids.push(await createTestMember(name, status, sectionIds));
    }
    const { projectRow } = await createProjectWithTeam(ids[0]);

    expect(await foundNames({ query: "nowak JAN" })).toEqual(["Jan Nowak"]);
    expect(await foundNames({ query: "%_" })).toEqual(["Ewa 100%_pewna"]);
    expect(await foundNames({ status: "new" })).toEqual(["Ewa 100%_pewna"]);
    expect(await foundNames({ sectionId: sections.Backend })).toEqual([
      "Anna Nowak",
      "Jan Nowak",
    ]);
    expect(await foundNames({ projectId: projectRow.id })).toEqual([
      "Anna Nowak",
    ]);

    await db
      .update(roleAssignment)
      .set({ endedAt: new Date() })
      .where(eq(roleAssignment.memberId, ids[1]));
    expect(await foundNames({ sectionId: sections.Backend })).toEqual([
      "Anna Nowak",
    ]);

    const page = await read(readSecret, "search_members", {
      query: "nowak",
      limit: 1,
      offset: 1,
    });
    expect(page).toMatchObject({
      total: 2,
      limit: 1,
      offset: 1,
      members: [{ fullName: "Jan Nowak", sections: [], projects: [] }],
    });
    const first = await read(readSecret, "search_members", { query: "anna" });
    expect(first.members).toMatchObject([
      {
        sections: [{ id: sections.Backend, name: "Backend" }],
        projects: [{ id: projectRow.id, name: "ToPWR" }],
      },
    ]);
  });

  it("keeps private data from read keys and owners who don't manage members", async () => {
    const memberId = await createTestMember("Anna Nowak", "active");
    await db
      .update(member)
      .set({ studentIndex: "123456", discordHandleHint: "anna" })
      .where(eq(member.id, memberId));
    await db
      .insert(memberEmail)
      .values({ memberId, email: "tajny@example.com", kind: "login" });
    await db.insert(memberHrNote).values({ memberId, content: "Notatka" });

    expect(await read(writeSecret, "get_member", { memberId })).toMatchObject({
      studentIndex: "123456",
      discordHandleHint: "anna",
      emails: [{ email: "tajny@example.com", kind: "login" }],
      hrNotes: "Notatka",
    });
    expect(await foundNames({ query: "tajny@" }, writeSecret)).toEqual([
      "Anna Nowak",
    ]);

    const weakSecret = await createTestApiKey(
      await createMemberWithoutGrants(),
      "write",
    );
    for (const secret of [readSecret, weakSecret]) {
      const profile = await read(secret, "get_member", { memberId });
      expect(profile.fullName).toBe("Anna Nowak");
      expect(JSON.stringify(profile)).not.toMatch(/tajny|Notatka|123456/u);
      expect(await foundNames({ query: "tajny@" }, secret)).toEqual([]);
    }
  });

  it("returns assignments with their IDs and calendar days", async () => {
    const memberId = await createTestMember("Anna Nowak", "active", [
      sections.Backend,
    ]);
    const [assignment] = await db
      .update(roleAssignment)
      .set({ startedAt: new Date(2024, 9, 1), endedAt: new Date(2025, 0, 1) })
      .where(eq(roleAssignment.memberId, memberId))
      .returning();
    const { projectRow, teamRow, membership } =
      await createProjectWithTeam(memberId);

    const expectedAssignment = {
      roleAssignmentId: assignment.id,
      startedAt: "2024-10-01",
      endedAt: "2025-01-01",
    };
    const expectedMembership = {
      teamMembershipId: membership.id,
      joinedAt: "2024-03-31",
      leftAt: null,
    };
    expect(await read(readSecret, "get_member", { memberId })).toMatchObject({
      roleAssignments: [
        {
          ...expectedAssignment,
          role: { scope: "section" },
          section: { id: sections.Backend },
        },
      ],
      teamMemberships: [
        { ...expectedMembership, team: { id: teamRow.id, name: "Frontend" } },
      ],
    });
    for (const projectId of [projectRow.id, "topwr"]) {
      expect(
        await read(readSecret, "get_project", { projectId }),
      ).toMatchObject({
        id: projectRow.id,
        startedAt: "2024-03-01",
        teams: [
          { id: teamRow.id, members: [{ ...expectedMembership, member: {} }] },
        ],
      });
    }
    const sectionId = sections.Backend;
    expect(await read(readSecret, "get_section", { sectionId })).toMatchObject({
      name: "Backend",
      roleAssignments: [],
    });
    expect(
      await read(readSecret, "get_section", { sectionId, includeEnded: true }),
    ).toMatchObject({ roleAssignments: [expectedAssignment] });
  });

  it("lists projects by text and status", async () => {
    await db.insert(project).values([
      { name: "Eventownik", slug: "eventownik", status: "active" },
      { name: "Stary portal", slug: "portal", status: "completed" },
    ]);
    expect(
      await read(readSecret, "list_projects", { status: "completed" }),
    ).toMatchObject({ total: 1, projects: [{ slug: "portal" }] });
    expect(
      await read(readSecret, "list_projects", { query: "event" }),
    ).toMatchObject({ total: 1, projects: [{ slug: "eventownik" }] });
  });

  it.each([
    ["get_member", { memberId: "missing" }, "not_found"],
    ["get_project", { projectId: "missing" }, "not_found"],
    ["get_section", { sectionId: "missing" }, "not_found"],
    ["get_member", {}, "invalid"],
    ["search_members", { limit: 1000 }, "invalid"],
    ["search_members", { filter: "x" }, "invalid"],
  ])("%s refuses %j", async (name, input, code) => {
    const { isError, structuredContent } = await callTool(
      readSecret,
      name,
      input,
    );
    expect(isError).toBe(true);
    expect(structuredContent).toMatchObject({ code });
  });
});

describe("mCP search filters", () => {
  beforeEach(reset);

  it("accepts a project slug and refuses unknown IDs", async () => {
    const janId = await createTestMember("Jan Kowalski", "active");
    await createProjectWithTeam(janId);
    expect(await foundNames({ projectId: "topwr" })).toEqual(["Jan Kowalski"]);
    for (const input of [{ projectId: "brak" }, { sectionId: "brak" }]) {
      const result = await callTool(readSecret, "search_members", input);
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({ code: "not_found" });
    }
  });
});

describe("gET /commands", () => {
  beforeEach(reset);

  it("describes every write endpoint for REST clients", async () => {
    const response = await getCommands(
      new Request("http://localhost/api/v1/commands", {
        headers: { authorization: `Bearer ${readSecret}` },
      }),
    );
    const { data } = (await response.json()) as {
      data: {
        name: string;
        method: string;
        path: string;
        pathField: string | null;
        body: { properties: Record<string, unknown>; required?: string[] };
      }[];
    };
    expect(data.map(({ name }) => name)).toEqual(
      WRITE_COMMANDS.map(({ name }) => name),
    );
    for (const entry of data) {
      expect(entry.path).toMatch(/^\/api\/v1\//u);
      expect(entry.body).toMatchObject({ type: "object" });
      expect(entry.body.properties).toHaveProperty("confirmation");
    }
    const withPathId = data.filter(({ pathField }) => pathField !== null);
    expect(withPathId.length).toBeGreaterThan(0);
    for (const { path, pathField, body } of withPathId) {
      expect(path).toContain(":id");
      expect(Object.keys(body.properties)).not.toContain(pathField);
      expect(body.required ?? []).not.toContain(pathField);
    }
  });
});

describe("mCP board terms", () => {
  beforeEach(reset);

  it("lists the active board with the IDs needed to end a role", async () => {
    const board = await read(readSecret, "get_board_term");
    expect(board).toMatchObject({ state: "active" });
    const assignments = board.roleAssignments as {
      roleAssignmentId: string;
      member: { id: string };
    }[];
    expect(
      assignments.some(({ member: holder }) => holder.id === adminId),
    ).toBe(true);
    const missing = await callTool(readSecret, "get_board_term", {
      boardTermId: "brak",
    });
    expect(missing.isError).toBe(true);
  });
});
