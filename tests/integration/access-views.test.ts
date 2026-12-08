import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  registerAccessProvider,
  unregisterAccessProvider,
} from "@/lib/access/providers/registry";
import {
  getMemberAccess,
  getVisibleDiscrepancyCounts,
  listIntegrationProviders,
  listTargetDelegations,
} from "@/lib/access/views";
import { getMemberPermissions } from "@/lib/permissions";

import { discordRole } from "../fixtures/access";
import type { FakeProvider } from "../fixtures/fake-access-provider";
import { createFakeProvider } from "../fixtures/fake-access-provider";
import {
  createTestMember,
  insertRule,
  linkAccount,
  resetAccessTables,
} from "./access-helpers";
import { getAdminMemberId, resetMembersAndSections } from "./helpers";

const BACKEND_ROLE = discordRole("backend");
const EXTRA_ROLE = discordRole("stara");

describe("access views", () => {
  let provider: FakeProvider;
  let memberId: string;

  beforeEach(async () => {
    const sections = await resetMembersAndSections();
    await resetAccessTables();
    provider = createFakeProvider("discord");
    registerAccessProvider(provider);
    await insertRule(provider.root, {
      subjectType: "member_status",
      statuses: ["active"],
    });
    await insertRule(BACKEND_ROLE, {
      subjectType: "section",
      subjectId: sections.Backend,
    });
    await insertRule(EXTRA_ROLE, {
      subjectType: "section",
      subjectId: sections.Frontend,
    });
    memberId = await createTestMember("Jan Kowalski", "active", [
      sections.Backend,
    ]);
    await linkAccount(provider, memberId, "1", [provider.root, EXTRA_ROLE]);
  });

  afterEach(() => {
    unregisterAccessProvider("discord");
  });

  it("hides everything without a configured platform", async () => {
    provider.configured = false;
    const board = await getMemberPermissions(await getAdminMemberId());
    expect(listIntegrationProviders()).toEqual([]);
    expect(await getVisibleDiscrepancyCounts(board)).toBeNull();
    expect(await getMemberAccess(memberId, board)).toEqual([]);
  });

  it("shows expected and held targets of a member", async () => {
    const board = await getMemberPermissions(await getAdminMemberId());
    const [discord] = await getMemberAccess(memberId, board);
    const states = Object.fromEntries(
      discord.targets.map((target) => [
        target.target.id,
        [target.expected !== null, target.actual?.state ?? null],
      ]),
    );
    expect(states).toEqual({
      backend: [true, null],
      guild: [true, "member"],
      stara: [false, "member"],
    });
    const counts = await getVisibleDiscrepancyCounts(board);
    expect(counts?.byMember[memberId]).toBe(2);
  });

  it("explains why section roles aren't delegated", async () => {
    const rows = await listTargetDelegations("discord");
    const backend = rows.find(({ target }) => target.id === "backend");
    expect(backend?.status).toEqual({
      delegated: false,
      reason: "not_project_only",
    });
  });
});
