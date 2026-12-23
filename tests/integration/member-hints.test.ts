import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { db } from "@/db";
import { project, team, teamMember } from "@/db/schema/projects";
import { recordAccessEvent } from "@/lib/access/audit";
import { lookupDiscordAccounts } from "@/lib/access/discord-lookup";
import { getDiscrepancies } from "@/lib/access/discrepancies";
import {
  registerAccessProvider,
  unregisterAccessProvider,
} from "@/lib/access/providers/registry";
import { listAccessEvents } from "@/lib/access/views";
import { listActiveMembersWithoutTeam } from "@/lib/members/team-info";
import { getMemberPermissions } from "@/lib/permissions";

import type { FakeProvider } from "../fixtures/fake-access-provider";
import { createFakeProvider } from "../fixtures/fake-access-provider";
import {
  createTestMember,
  insertRule,
  linkAccount,
  resetAccessTables,
} from "./access-helpers";
import { getAdminMemberId, resetMembersAndSections } from "./helpers";

async function memberInProject(
  memberId: string,
  slug: string,
  status: "active" | "completed",
) {
  const [createdProject] = await db
    .insert(project)
    .values({ name: slug, slug, status })
    .returning();
  const [createdTeam] = await db
    .insert(team)
    .values({ projectId: createdProject.id, name: "Zespół" })
    .returning();
  const role = await db.query.roleDefinition.findFirst({
    where: (table, { eq }) => eq(table.scope, "project_team"),
  });
  if (role === undefined) {
    throw new Error("No project team role is seeded.");
  }
  await db
    .insert(teamMember)
    .values({ teamId: createdTeam.id, memberId, roleDefinitionId: role.id });
}

describe("member hints", () => {
  let provider: FakeProvider;

  beforeEach(async () => {
    await resetMembersAndSections();
    await db.delete(project);
    await resetAccessTables();
    provider = createFakeProvider("discord");
    registerAccessProvider(provider);
  });

  afterEach(() => {
    unregisterAccessProvider("discord");
  });

  it("lists active members without a current project team", async () => {
    const lonely = await createTestMember("Sama Osoba", "active");
    const inTeam = await createTestMember("W Zespole", "active");
    const finished = await createTestMember("Po Projekcie", "active");
    const inactive = await createTestMember("Nieaktywna", "inactive");
    await memberInProject(inTeam, "aktywny", "active");
    await memberInProject(finished, "skonczony", "completed");

    const result = await listActiveMembersWithoutTeam();

    expect(result).toContain(lonely);
    expect(result).toContain(finished);
    expect(result).not.toContain(inTeam);
    expect(result).not.toContain(inactive);
    expect(await listActiveMembersWithoutTeam(db, [inTeam, lonely])).toEqual([
      lonely,
    ]);
  });

  it("still expects the member on the server and suggests nothing", async () => {
    await insertRule(provider.root, {
      subjectType: "member_status",
      statuses: ["active"],
    });
    const lonely = await createTestMember("Sama Osoba", "active");
    expect(await listActiveMembersWithoutTeam(db, [lonely])).toEqual([lonely]);

    // Without an account the server is still expected (a missing identity)…
    const before = await getDiscrepancies({ memberId: lonely });
    expect(before.map(({ kind }) => kind)).toEqual(["missing_identity"]);

    // …and once on the server there is nothing to correct.
    await linkAccount(provider, lonely, "1", [provider.root]);
    expect(await getDiscrepancies({ memberId: lonely })).toEqual([]);
  });

  it("filters the access history to one person", async () => {
    const adminId = await getAdminMemberId();
    const anna = await createTestMember("Anna", "active");
    const jan = await createTestMember("Jan", "active");
    for (const memberId of [anna, jan, anna]) {
      await recordAccessEvent(db, {
        provider: "discord",
        action: "link",
        memberId,
        subjectSnapshot: { memberName: null, account: null },
        triggeredByMemberId: adminId,
      });
    }
    const permissions = await getMemberPermissions(adminId);

    const all = await listAccessEvents(permissions, {
      provider: "discord",
      page: 1,
      pageSize: 25,
    });
    const own = await listAccessEvents(permissions, {
      provider: "discord",
      memberId: anna,
      page: 1,
      pageSize: 25,
    });

    expect(all.total).toBe(3);
    expect(own.total).toBe(2);
  });

  it("looks up only unlinked server accounts", async () => {
    const owner = await createTestMember("Zajęty", "active");
    await linkAccount(provider, owner, "1", []);
    await linkAccount(provider, null, "2", [provider.root]);
    // Left the server: neither matched nor suggested.
    await linkAccount(provider, null, "3", []);

    const result = await lookupDiscordAccounts("user-2", "");
    expect(result.exact?.handle).toBe("user-2");
    const linked = await lookupDiscordAccounts("user-1", "");
    expect(linked.exact).toBeNull();
    const left = await lookupDiscordAccounts("user-3", "");
    expect(left.exact).toBeNull();
    expect(left.candidates).toEqual([]);
  });
});
