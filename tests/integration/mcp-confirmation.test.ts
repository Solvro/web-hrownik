import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST } from "@/app/api/v1/mcp/route";
import { db } from "@/db";
import { apiAuditEvent } from "@/db/schema/api-keys";
import { member } from "@/db/schema/members";
import {
  registerAccessProvider,
  unregisterAccessProvider,
} from "@/lib/access/providers/registry";

import { discordRole } from "../fixtures/access";
import type { FakeProvider } from "../fixtures/fake-access-provider";
import { createFakeProvider } from "../fixtures/fake-access-provider";
import {
  createTestMember,
  insertRule,
  linkAccount,
  membershipsOf,
  resetAccessTables,
} from "./access-helpers";
import { apiRequest, createTestApiKey } from "./api-helpers";
import { getAdminMemberId, resetMembersAndSections } from "./helpers";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const ROLE = discordRole("active");

let provider: FakeProvider;
let secret: string;

async function callTool(name: string, input: Record<string, unknown>) {
  const request = apiRequest("/mcp", {
    method: "POST",
    secret,
    body: {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: input },
    },
  });
  request.headers.set("accept", "application/json, text/event-stream");
  request.headers.set("mcp-protocol-version", "2025-06-18");
  const response = await POST(request);
  const text = await response.text();
  const event = /^data: (.+)$/mu.exec(text)?.[1] ?? text;
  const { result } = JSON.parse(event) as {
    result: {
      isError?: boolean;
      structuredContent: {
        status: string;
        platforms: { fingerprint: string }[];
      };
    };
  };
  return result;
}

describe("confirming platform changes through MCP", () => {
  beforeEach(async () => {
    await resetAccessTables();
    await db.delete(apiAuditEvent);
    await resetMembersAndSections();
    provider = createFakeProvider("discord");
    registerAccessProvider(provider);
    secret = await createTestApiKey(await getAdminMemberId(), "write");
  });

  afterEach(() => {
    unregisterAccessProvider("discord");
  });

  it("previews first, then saves and applies the confirmed plan", async () => {
    const memberId = await createTestMember("Jan Nowak", "new");
    const accountId = await linkAccount(provider, memberId, "1", [
      provider.root,
    ]);
    await insertRule(ROLE, {
      subjectType: "member_status",
      statuses: ["active"],
    });

    const input = { memberId, status: "active" };
    const preview = await callTool("update_member", input);
    expect(preview.isError).toBeUndefined();
    expect(preview.structuredContent.status).toBe("confirmation_required");
    const before = await db.query.member.findFirst({
      where: eq(member.id, memberId),
    });
    expect(before?.status).toBe("new");
    expect(await db.$count(apiAuditEvent)).toBe(0);

    const [{ fingerprint }] = preview.structuredContent.platforms;
    const saved = await callTool("update_member", {
      ...input,
      confirmation: { platforms: { discord: { apply: true, fingerprint } } },
    });
    expect(saved.structuredContent.status).toBe("saved");
    expect(await membershipsOf(accountId)).toContain(
      `discord_role:${ROLE.id}:member`,
    );
    const batch = await db.query.accessOperationBatch.findFirst();
    expect(batch?.origin).toBe("mcp.member.update");
  });
});
