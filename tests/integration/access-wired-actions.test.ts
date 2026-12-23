import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  commitLegacyMemberImport,
  commitRecruitmentImport,
  createMember,
  deleteMember,
  previewCreateMember,
  previewDeleteMember,
  previewLegacyMemberImportAccess,
  previewRecruitmentImportAccess,
  previewUpdateMember,
  updateMember,
} from "@/actions/members";
import {
  addProjectStatusEntry,
  addTeamMember,
  assignProjectMemberToTeam,
  deleteProject,
  deleteTeam,
  previewAddProjectStatusEntry,
  previewAddTeamMember,
  previewAssignProjectMemberToTeam,
  previewDeleteProject,
  previewRemoveTeamMember,
  previewUpdateTeamMemberDetails,
  removeTeamMember,
  updateTeamMemberDetails,
} from "@/actions/projects";
import {
  assignRole,
  deleteRoleDefinition,
  endRoleAssignment,
  previewAssignRole,
  previewEndRoleAssignment,
} from "@/actions/roles";
import { deleteSection, previewDeleteSection } from "@/actions/sections";
import { db } from "@/db";
import {
  accessOperation,
  accessRule,
  externalAccount,
  externalMembership,
} from "@/db/schema/access";
import { member } from "@/db/schema/members";
import { project, team, teamMember } from "@/db/schema/projects";
import { roleAssignment, roleDefinition } from "@/db/schema/roles";
import { getDiscrepancies } from "@/lib/access/discrepancies";
import type { AccessApprovals, AccessPreview } from "@/lib/access/operations";
import { STALE_PREVIEW_MESSAGE } from "@/lib/access/operations";
import {
  registerAccessProvider,
  unregisterAccessProvider,
} from "@/lib/access/providers/registry";
import type { MemberFormValues } from "@/lib/schemas/members";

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
import { createMemberWithoutGrants, resetMembersAndSections } from "./helpers";

const actor = vi.hoisted(() => ({ memberId: null as string | null }));
vi.mock("@/lib/current-member", async () => {
  const { getAdminMemberId: adminId } = await import("./helpers");
  return {
    getCurrentMember: async () => ({
      id: actor.memberId ?? (await adminId()),
    }),
  };
});

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const redirects = vi.hoisted(() => ({ paths: [] as string[] }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    redirects.paths.push(path);
    throw new Error(`NEXT_REDIRECT ${path}`);
  },
}));

const BACKEND_ROLE = discordRole("backend");
const TEAM_ROLE = discordRole("topwr-frontend");
const PROJECT_ROLE = discordRole("topwr");

function operationsOf(preview: AccessPreview, key = "discord") {
  const provider = preview.providers.find((entry) => entry.key === key);
  return (provider?.operations ?? []).map(
    ({ kind, target }) => `${kind} ${target.id}`,
  );
}

function approve(preview: AccessPreview, apply = true): AccessApprovals {
  return Object.fromEntries(
    preview.providers.map((provider) => [
      provider.key,
      { apply, fingerprint: provider.fingerprint },
    ]),
  );
}

function memberForm(
  overrides: Partial<MemberFormValues> = {},
): MemberFormValues {
  return {
    fullName: "Nowa Osoba",
    status: "new",
    emails: [{ email: "nowa@example.com", kind: "login" }],
    roleAssignments: [],
    ...overrides,
  };
}

function recruitmentRow(rowNumber: number, fullName: string) {
  return {
    rowNumber,
    include: true,
    externalId: `ev-${rowNumber}`,
    fullName,
    email: `osoba${rowNumber}@example.com`,
    emailKind: "notification" as const,
    studentIndex: "",
    githubUsername: "",
    discordHandleHint: "",
    facebookUrl: "",
    studyDepartment: "",
    studyField: "",
    studyYear: "" as const,
    sectionIds: [],
  };
}

function unwrap<T extends { ok: boolean }>(
  result: T,
): Extract<T, { ok: true }> {
  if (!result.ok) {
    throw new Error("Expected a successful result.");
  }
  return result as Extract<T, { ok: true }>;
}

async function expectRedirect(promise: Promise<unknown>, path: string) {
  await expect(promise).rejects.toThrow(`NEXT_REDIRECT ${path}`);
}

describe("actions changing expected access", () => {
  let discord: FakeProvider;
  let sections: Record<string, string>;
  let janId: string;
  let janAccountId: string;

  beforeEach(async () => {
    redirects.paths = [];
    actor.memberId = null;
    sections = await resetMembersAndSections();
    await db.delete(project);
    await resetAccessTables();
    discord = createFakeProvider("discord");
    registerAccessProvider(discord);

    await insertRule(discord.root, {
      subjectType: "member_status",
      statuses: ["new", "active", "honorary"],
    });
    await insertRule(BACKEND_ROLE, {
      subjectType: "section",
      subjectId: sections.Backend,
    });
    janId = await createTestMember("Jan Kowalski", "active", [
      sections.Backend,
    ]);
    janAccountId = await linkAccount(discord, janId, "1", [
      discord.root,
      BACKEND_ROLE,
    ]);
  });

  afterEach(() => {
    unregisterAccessProvider("discord");
    unregisterAccessProvider("github");
  });

  describe("createMember", () => {
    it("invites the created member with the previewed fingerprint", async () => {
      const preview = await previewCreateMember(memberForm());
      expect(operationsOf(preview)).toEqual(["invite guild"]);
      // Admin and Jan: the previewed member was rolled back.
      expect(await db.query.member.findMany()).toHaveLength(2);

      const result = await createMember(memberForm(), approve(preview));

      const [operation] = result.executions[0].operations;
      expect(operation).toMatchObject({
        status: "succeeded",
        memberId: result.id,
      });
      expect(operation.inviteUrl).toMatch(/^https:\/\/discord\.gg\//);
    });

    it("links a found Discord account and offers no invitation", async () => {
      const foundId = await linkAccount(discord, null, "77", [discord.root]);
      const form = memberForm({
        discordAccountId: foundId,
        discordHandleHint: "user-77",
      });

      const preview = await previewCreateMember(form);
      expect(operationsOf(preview)).toEqual([]);

      const result = await createMember(form, approve(preview));

      expect(result.executions.flatMap(({ operations }) => operations)).toEqual(
        [],
      );
      const linked = await db.query.externalAccount.findFirst({
        where: eq(externalAccount.id, foundId),
      });
      expect(linked?.memberId).toBe(result.id);
    });

    it("refuses an account that no longer fits the submitted name", async () => {
      const foundId = await linkAccount(discord, null, "77", [discord.root]);
      const botId = await linkAccount(discord, null, "78", [discord.root]);
      const ignoredId = await linkAccount(discord, null, "79", [discord.root]);
      const leftId = await linkAccount(discord, null, "80", []);
      await db
        .update(externalAccount)
        .set({ isBot: true })
        .where(eq(externalAccount.id, botId));
      await db
        .update(externalAccount)
        .set({ disposition: "ignored" })
        .where(eq(externalAccount.id, ignoredId));
      const attempts = [
        { id: foundId, name: "user-anna" },
        { id: foundId, name: "" },
        { id: botId, name: "user-78" },
        { id: ignoredId, name: "user-79" },
        { id: leftId, name: "user-80" },
        { id: janAccountId, name: "user-1" },
      ];
      for (const { id, name } of attempts) {
        await expect(
          createMember(
            memberForm({ discordAccountId: id, discordHandleHint: name }),
          ),
        ).rejects.toThrow();
      }
      expect(
        await db.query.member.findFirst({
          where: eq(member.fullName, "Nowa Osoba"),
        }),
      ).toBeUndefined();
    });

    it("refuses to link the account without integration rights", async () => {
      const foundId = await linkAccount(discord, null, "77", [discord.root]);
      actor.memberId = await createMemberWithoutGrants();
      await expect(
        createMember(memberForm({ discordAccountId: foundId })),
      ).rejects.toThrow();
      expect(
        await db.query.member.findFirst({
          where: eq(member.fullName, "Nowa Osoba"),
        }),
      ).toBeUndefined();
    });

    it("rejects a stale preview and creates nothing", async () => {
      const preview = await previewCreateMember(memberForm());
      await insertRule(discordRole("nowi"), {
        subjectType: "member_status",
        statuses: ["new"],
      });

      await expect(
        createMember(memberForm(), approve(preview)),
      ).rejects.toThrow(STALE_PREVIEW_MESSAGE);
      expect(
        await db.query.member.findFirst({
          where: eq(member.fullName, "Nowa Osoba"),
        }),
      ).toBeUndefined();
    });

    it("works without a configured platform and skips the preview", async () => {
      discord.configured = false;
      const preview = await previewCreateMember(memberForm());
      expect(preview.providers).toEqual([]);
      const result = await createMember(memberForm());
      expect(result.executions).toEqual([]);
    });
  });

  describe("updateMember", () => {
    it("leaves a discrepancy when the platform is unchecked", async () => {
      const preview = await previewUpdateMember(janId, { status: "inactive" });
      expect(operationsOf(preview)).toEqual(["remove_from_platform guild"]);

      const { executions } = await updateMember(
        janId,
        { status: "inactive" },
        approve(preview, false),
      );

      expect(executions).toEqual([]);
      expect(discord.executed).toEqual([]);
      const discrepancies = await getDiscrepancies({ memberId: janId });
      expect(discrepancies.map(({ kind }) => kind)).toContain("extra_access");
    });

    it("applies the approved diff", async () => {
      const preview = await previewUpdateMember(janId, { status: "inactive" });
      await updateMember(janId, { status: "inactive" }, approve(preview));

      expect(await membershipsOf(janAccountId)).toEqual([]);
      expect(await getDiscrepancies({ memberId: janId })).toEqual([]);
    });
  });

  describe("updateMember by a non-board member", () => {
    it("edits only the self-editable fields and leaves access untouched", async () => {
      actor.memberId = janId;
      const input = {
        fullName: "",
        status: "inactive" as const,
        emails: [],
        studyField: "Informatyka",
      };

      const preview = await previewUpdateMember(janId, input);
      expect(operationsOf(preview)).toEqual([]);

      const { executions } = await updateMember(janId, input);

      expect(executions).toEqual([]);
      const row = await db.query.member.findFirst({
        where: eq(member.id, janId),
      });
      expect(row?.status).toBe("active");
      expect(row?.fullName).toBe("Jan Kowalski");
      expect(row?.studyField).toBe("Informatyka");
      expect(await membershipsOf(janAccountId)).not.toEqual([]);
    });

    it("refuses editing someone else", async () => {
      actor.memberId = await createTestMember("Obca", "active");
      await expect(
        updateMember(janId, { studyField: "Informatyka" }),
      ).rejects.toThrow("Brak uprawnień do edycji tego profilu.");
    });
  });

  describe("deleteMember", () => {
    it("removes the linked accounts and redirects when everything succeeded", async () => {
      const preview = await previewDeleteMember(janId);
      expect(operationsOf(preview)).toEqual(["remove_from_platform guild"]);
      expect(preview.providers[0].applyByDefault).toBe(true);
      expect(preview.labels.members[janId]).toBe("Jan Kowalski");

      await expectRedirect(deleteMember(janId, approve(preview)), "/members");
      expect(await membershipsOf(janAccountId)).toEqual([]);
    });

    it("reports a partial failure with a snapshot instead of redirecting", async () => {
      const github = createFakeProvider("github");
      registerAccessProvider(github);
      await insertRule(github.root, {
        subjectType: "member_status",
        statuses: ["active"],
      });
      const githubAccountId = await linkAccount(github, janId, "100", [
        github.root,
      ]);
      github.respond = () => ({
        status: "failed",
        error: "Must have admin rights",
        retryable: false,
      });

      const preview = await previewDeleteMember(janId);
      expect(operationsOf(preview, "github")).toEqual([
        "remove_from_platform Solvro",
      ]);
      const result = await deleteMember(janId, approve(preview));

      expect(redirects.paths).toEqual([]);
      expect(result.redirectTo).toBe("/members");
      const statuses = Object.fromEntries(
        result.executions.map((execution) => [
          execution.provider ?? "-",
          execution.operations.map(({ status }) => status),
        ]),
      );
      expect(statuses).toEqual({ discord: ["succeeded"], github: ["failed"] });

      const failed = await db.query.accessOperation.findFirst({
        where: eq(accessOperation.provider, "github"),
        with: { batch: true },
      });
      expect(failed?.memberId).toBeNull();
      expect(failed?.batch.subjectSnapshot[janId]).toMatchObject({
        fullName: "Jan Kowalski",
        accounts: expect.arrayContaining([
          expect.objectContaining({ externalId: "100" }),
        ]) as unknown,
      });
      // The GitHub account stays in the inventory as an unknown account.
      const account = await db.query.externalAccount.findFirst({
        where: (table, { eq: equals }) => equals(table.id, githubAccountId),
      });
      expect(account).toMatchObject({
        memberId: null,
        disposition: "unmatched",
      });
    });
  });

  describe("role assignments", () => {
    it("previews and applies assigning and ending a section role", async () => {
      const ewaId = await createTestMember("Ewa Nowak", "active");
      await linkAccount(discord, ewaId, "2", [discord.root]);
      const sectionRole = await db.query.roleDefinition.findFirst({
        where: eq(roleDefinition.scope, "section"),
      });
      const draft = {
        roleDefinitionId: sectionRole?.id ?? "",
        sectionId: sections.Backend,
      };

      const assignPreview = await previewAssignRole(ewaId, draft);
      expect(operationsOf(assignPreview)).toEqual(["add backend"]);
      await assignRole(ewaId, draft, approve(assignPreview));

      const assignment = await db.query.roleAssignment.findFirst({
        where: eq(roleAssignment.memberId, ewaId),
      });
      const endPreview = await previewEndRoleAssignment(assignment?.id ?? "");
      expect(operationsOf(endPreview)).toEqual(["remove backend"]);
      const { executions } = await endRoleAssignment(
        assignment?.id ?? "",
        approve(endPreview),
      );
      expect(executions[0].operations[0].status).toBe("succeeded");
    });
  });

  describe("teams and projects", () => {
    let projectId: string;
    let teamId: string;
    let teamRoleId: string;

    beforeEach(async () => {
      const [created] = await db
        .insert(project)
        .values({ name: "ToPWR", slug: "topwr" })
        .returning();
      projectId = created.id;
      const [createdTeam] = await db
        .insert(team)
        .values({ projectId, name: "Frontend" })
        .returning();
      teamId = createdTeam.id;
      const role = await db.query.roleDefinition.findFirst({
        where: eq(roleDefinition.scope, "project_team"),
      });
      teamRoleId = role?.id ?? "";
      await insertRule(TEAM_ROLE, { subjectType: "team", subjectId: teamId });
      await insertRule(PROJECT_ROLE, {
        subjectType: "project",
        subjectId: projectId,
      });
    });

    async function joinTeam() {
      const preview = await previewAddTeamMember(teamId, janId, teamRoleId);
      expect(operationsOf(preview).toSorted()).toEqual([
        "add topwr",
        "add topwr-frontend",
      ]);
      await addTeamMember(teamId, janId, teamRoleId, approve(preview));
      const membership = await db.query.teamMember.findFirst({
        where: eq(teamMember.memberId, janId),
      });
      return membership?.id ?? "";
    }

    it("grants and revokes team roles", async () => {
      const membershipId = await joinTeam();
      const removePreview = await previewRemoveTeamMember(membershipId);
      expect(operationsOf(removePreview).toSorted()).toEqual([
        "remove topwr",
        "remove topwr-frontend",
      ]);
      await removeTeamMember(membershipId, approve(removePreview));
      expect(await membershipsOf(janAccountId)).toEqual([
        "discord_guild:guild:member",
        "discord_role:backend:member",
      ]);
    });

    it("previews leaving a team through the membership details", async () => {
      const membershipId = await joinTeam();
      const input = {
        roleDefinitionId: teamRoleId,
        joinedAt: "2026-01-01",
        leftAt: "2026-02-01",
      };
      const preview = await previewUpdateTeamMemberDetails(membershipId, input);
      expect(operationsOf(preview)).toHaveLength(2);
      await updateTeamMemberDetails(membershipId, input, approve(preview));
      expect(await membershipsOf(janAccountId)).toHaveLength(2);
    });

    it("assigns a project member to a new team", async () => {
      const input = {
        projectId,
        memberId: janId,
        teamId: "new",
        newTeamName: "Mobile",
        roleDefinitionId: teamRoleId,
      };
      const preview = await previewAssignProjectMemberToTeam(input);
      expect(operationsOf(preview)).toEqual(["add topwr"]);
      // The preview's team was rolled back.
      expect(await db.query.team.findMany()).toHaveLength(1);
      await assignProjectMemberToTeam(input, approve(preview));
      expect(await db.query.team.findMany()).toHaveLength(2);
    });

    it("removes project grants when the project is completed", async () => {
      await joinTeam();
      const preview = await previewAddProjectStatusEntry(
        projectId,
        "completed",
      );
      expect(operationsOf(preview).toSorted()).toEqual([
        "remove topwr",
        "remove topwr-frontend",
      ]);
      await addProjectStatusEntry(projectId, "completed", approve(preview));
      expect(await membershipsOf(janAccountId)).toHaveLength(2);
    });

    it("deletes a team together with its rules", async () => {
      const [emptyTeam] = await db
        .insert(team)
        .values({ projectId, name: "Pusty" })
        .returning();
      await insertRule(discordRole("pusty"), {
        subjectType: "team",
        subjectId: emptyTeam.id,
      });
      await deleteTeam(emptyTeam.id);
      const rules = await db.query.accessRule.findMany({
        where: eq(accessRule.subjectId, emptyTeam.id),
      });
      expect(rules).toEqual([]);
    });

    it("deletes a project with its rules, leaving now unmanaged roles alone", async () => {
      await joinTeam();
      const preview = await previewDeleteProject(projectId);
      // Their last rules go with the project, so the roles become unmanaged.
      expect(operationsOf(preview)).toEqual([]);
      await expectRedirect(
        deleteProject(projectId, approve(preview)),
        "/projects",
      );
      const rules = await db.query.accessRule.findMany();
      expect(rules.map(({ targetId }) => targetId).toSorted()).toEqual([
        "backend",
        "guild",
      ]);
      expect(await membershipsOf(janAccountId)).toHaveLength(4);
    });
  });

  it("deletes a role definition together with its access rules", async () => {
    const [role] = await db
      .insert(roleDefinition)
      .values({ scope: "section", name: "Tymczasowa rola" })
      .returning();
    await insertRule(discordRole("tymczasowa"), {
      subjectType: "role_definition",
      subjectId: role.id,
    });

    await deleteRoleDefinition(role.id);

    expect(
      await db.query.roleDefinition.findFirst({
        where: eq(roleDefinition.id, role.id),
      }),
    ).toBeUndefined();
    expect(
      await db.query.accessRule.findMany({
        where: eq(accessRule.subjectId, role.id),
      }),
    ).toEqual([]);
  });

  it("deletes a section with its rules, keeping roles still granted otherwise", async () => {
    const OTHER_ROLE = discordRole("programisci");
    await insertRule(OTHER_ROLE, {
      subjectType: "section",
      subjectId: sections.Backend,
    });
    await insertRule(OTHER_ROLE, {
      subjectType: "section",
      subjectId: sections.Frontend,
    });
    await db.insert(externalMembership).values({
      externalAccountId: janAccountId,
      provider: "discord",
      targetKind: OTHER_ROLE.kind,
      targetId: OTHER_ROLE.id,
      state: "member",
      seenVia: "scan",
    });
    const preview = await previewDeleteSection(sections.Backend);
    // „backend" becomes unmanaged and stays; „programisci" is still mapped
    // to another section, so Jan no longer qualifies for it.
    expect(operationsOf(preview)).toEqual(["remove programisci"]);
    await expectRedirect(
      deleteSection(sections.Backend, approve(preview, false)),
      "/sections",
    );
    const rules = await db.query.accessRule.findMany();
    expect(rules.map(({ targetId }) => targetId).toSorted()).toEqual([
      "guild",
      "programisci",
    ]);
  });

  describe("member imports", () => {
    it("previews and applies platform changes per recruited person", async () => {
      const input = {
        edition: "Rekrutacja 2026Z",
        joinedAt: "2026-10-15",
        rows: [recruitmentRow(2, "Anna Nowa"), recruitmentRow(3, "Piotr Nowy")],
      };
      const preview = unwrap(await previewRecruitmentImportAccess(input));
      expect(preview.rows.map(({ fullName }) => fullName)).toEqual([
        "Anna Nowa",
        "Piotr Nowy",
      ]);
      // Approve Anna only; Piotr is created without platform changes.
      const [anna] = preview.rows;
      const result = unwrap(
        await commitRecruitmentImport(input, {
          [String(anna.rowNumber)]: approve(anna.preview),
        }),
      );
      const [annaResult, piotrResult] = result.summary.rows;
      expect(annaResult.outcome).toBe("created");
      expect(annaResult.access?.[0].operations[0].inviteUrl).toMatch(
        /^https:\/\/discord\.gg\//,
      );
      expect(piotrResult).toMatchObject({ outcome: "created", access: [] });
    });

    it("previews and applies platform changes per legacy row", async () => {
      const rows = [
        {
          rowNumber: 5,
          include: true,
          fullName: "Stary Członek",
          status: "active" as const,
          email: "stary@example.com",
          emailKind: "login" as const,
          githubUsername: "",
          discordHandleHint: "",
          facebookUrl: "",
          studentIndex: "",
          studyDepartment: "",
          studyField: "",
          studyYear: "",
          joinedAt: "2020-10-01",
          sectionNames: ["Backend"],
          parentId: "",
          parentNameRaw: "",
          noteLines: [],
        },
      ];
      const previews = await previewLegacyMemberImportAccess(rows);
      expect(previews).toHaveLength(1);
      // No account yet: the role waits for the member to join the server.
      expect(previews[0].preview.providers[0].blocked).toHaveLength(1);
      const summary = await commitLegacyMemberImport(rows, {
        "5": approve(previews[0].preview),
      });
      expect(summary.rows[0]).toMatchObject({ outcome: "created" });
      expect(summary.rows[0].access?.[0].operations[0].status).toBe(
        "succeeded",
      );
    });
  });
});
