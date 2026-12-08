import { RequestError } from "@octokit/request-error";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Transaction } from "@/db";
import { db } from "@/db";
import {
  accessEvent,
  accessOperation,
  externalMembership,
} from "@/db/schema/access";
import { githubExternalContributor } from "@/db/schema/github";
import { member } from "@/db/schema/members";
import { getDiscrepancies } from "@/lib/access/discrepancies";
import {
  STALE_PREVIEW_MESSAGE,
  commitWithAccessChanges,
  previewAccessChanges,
} from "@/lib/access/operations";
import { githubAccessProvider } from "@/lib/access/providers/github";
import { registerAccessProvider } from "@/lib/access/providers/registry";
import { runAccessWorker } from "@/lib/access/worker";
import * as githubOrg from "@/lib/integrations/github-org";
import { GithubRateLimitError } from "@/lib/integrations/github-rate-limit";
import type { MemberPermissions } from "@/lib/permissions";
import { getMemberPermissions } from "@/lib/permissions";
import type { MemberStatus } from "@/lib/schemas/members";

import { ORG, githubTeam } from "../fixtures/access";
import type { FakeOrgWorld } from "../fixtures/fake-github-org";
import {
  acceptInvitation,
  addMember,
  addTeam,
  addUser,
  createWorld,
  installFakeGithubOrg,
  putInTeam,
} from "../fixtures/fake-github-org";
import {
  createTestMember,
  insertRule,
  resetAccessTables,
} from "./access-helpers";
import { accountOf, holdingsOf, scanGithub } from "./github-helpers";
import { getAdminMemberId, resetMembersAndSections } from "./helpers";

vi.mock("@/lib/integrations/github-org", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@/lib/integrations/github-org")>();
  const replaced = Object.fromEntries(
    Object.entries(original)
      .filter(
        ([name, value]) => typeof value === "function" && /^[a-z]/.test(name),
      )
      .map(([name]) => [name, vi.fn()]),
  );
  return { ...original, ...replaced };
});

vi.mock("@/lib/integrations/github", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/integrations/github")>()),
  isGithubConfigured: () => true,
  getGithubOrgName: () => "Solvro",
}));

const KN_SOLVRO = githubTeam("5");

function requestError(status: number, data: unknown) {
  return new RequestError("GitHub error", status, {
    request: {
      method: "POST",
      url: "https://api.github.com/orgs/Solvro/invitations",
      headers: {},
    },
    response: { status, url: "", headers: {}, data },
  });
}

let world: FakeOrgWorld;
let board: MemberPermissions;

function setStatus(memberId: string, status: MemberStatus) {
  return async (tx: Transaction) => {
    await tx.update(member).set({ status }).where(eq(member.id, memberId));
  };
}

async function preview(
  memberId: string,
  mutate: (tx: Transaction) => Promise<unknown>,
) {
  const result = await previewAccessChanges(mutate, {
    memberIds: [memberId],
    permissions: board,
  });
  const github = result.providers.find(({ key }) => key === "github");
  if (github === undefined) {
    throw new Error("GitHub missing from the preview");
  }
  return github;
}

async function change(
  memberId: string,
  mutate: (tx: Transaction) => Promise<unknown>,
  apply = true,
) {
  const github = await preview(memberId, mutate);
  const { executions } = await commitWithAccessChanges(mutate, {
    memberIds: [memberId],
    permissions: board,
    approved: { github: { apply, fingerprint: github.fingerprint } },
    origin: "member.update",
  });
  return {
    operations: github.operations,
    execution: executions.at(0)?.operations ?? [],
  };
}

function describeOps(operations: { kind: string; target: { kind: string } }[]) {
  return operations.map(({ kind, target }) => `${kind} ${target.kind}`);
}

async function accept(userId: number) {
  acceptInvitation(world, userId);
  await scanGithub();
}

describe("access lifecycle on GitHub", () => {
  beforeEach(async () => {
    await resetMembersAndSections();
    await resetAccessTables();
    await db.delete(githubExternalContributor);
    world = createWorld();
    installFakeGithubOrg(world, vi.mocked(githubOrg));
    registerAccessProvider(githubAccessProvider);
    board = await getMemberPermissions(await getAdminMemberId());
    addUser(world, 10, "jan");
    addTeam(world, 5, "KN Solvro");
    await insertRule(ORG, {
      subjectType: "member_status",
      statuses: ["new", "active", "honorary"],
    });
    await insertRule(KN_SOLVRO, {
      subjectType: "member_status",
      statuses: ["active"],
      level: "member",
    });
  });

  it("walks a member through new, active, honorary, inactive and active again", async () => {
    const memberId = await createTestMember("Jan Kowalski", "inactive");
    await db
      .update(member)
      .set({ githubUsername: "jan" })
      .where(eq(member.id, memberId));
    await scanGithub();
    const linked = await accountOf("10");
    expect(linked.memberId).toBe(memberId);

    // new: invited to the organization.
    const invited = await change(memberId, setStatus(memberId, "new"));
    expect(describeOps(invited.operations)).toEqual(["invite github_org"]);
    expect(invited.execution.map(({ status }) => status)).toEqual([
      "succeeded",
    ]);
    const [invitation] = world.invitations;
    expect(invitation.userId).toBe(10);
    const account = await accountOf("10");
    const row = await db.query.externalMembership.findFirst({
      where: eq(externalMembership.externalAccountId, account.id),
    });
    expect(row).toMatchObject({
      state: "invited",
      externalRef: String(invitation.id),
    });
    expect(row?.expiresAt?.getTime()).toBe(
      invitation.createdAt.getTime() + 7 * 24 * 60 * 60 * 1000,
    );

    await accept(10);

    // active: also in KN Solvro.
    const activated = await change(memberId, setStatus(memberId, "active"));
    expect(describeOps(activated.operations)).toEqual(["add github_team"]);
    expect(world.teamMembers.get(5)?.get(10)).toBe("member");

    // honorary: stays in the organization, leaves KN Solvro.
    const honorary = await change(memberId, setStatus(memberId, "honorary"));
    expect(describeOps(honorary.operations)).toEqual(["remove github_team"]);
    expect(world.teamMembers.get(5)?.has(10)).toBe(false);
    expect(world.members.has(10)).toBe(true);

    // inactive: removed from the organization.
    const inactive = await change(memberId, setStatus(memberId, "inactive"));
    expect(describeOps(inactive.operations)).toEqual([
      "remove_from_platform github_org",
    ]);
    expect(world.members.has(10)).toBe(false);
    expect(await holdingsOf("10")).toEqual([]);

    // active again: invited, and the team follows the acceptance.
    const back = await change(memberId, setStatus(memberId, "active"));
    expect(describeOps(back.operations)).toEqual([
      "invite github_org",
      "add github_team",
    ]);
    expect(back.operations[1].precondition).toBe("sends_invite");
    expect(back.execution.map(({ status }) => status)).toEqual([
      "succeeded",
      "succeeded",
    ]);
    expect(world.invitations).toHaveLength(1);
    expect(await holdingsOf("10")).toEqual([
      "github_org:Solvro:invited",
      "github_team:5:invited",
    ]);

    // The scan sees the pending team membership too.
    await scanGithub();
    expect(await holdingsOf("10")).toEqual([
      "github_org:Solvro:invited",
      "github_team:5:invited",
    ]);
    const pendingDiscrepancies = await getDiscrepancies({
      provider: "github",
      memberId,
    });
    expect(pendingDiscrepancies.map(({ kind }) => kind)).toEqual([
      "pending_invite",
      "pending_invite",
    ]);

    await accept(10);
    expect(await holdingsOf("10")).toEqual([
      "github_org:Solvro:member",
      "github_team:5:member",
    ]);
    expect(await getDiscrepancies({ provider: "github", memberId })).toEqual(
      [],
    );
  });

  it("changes only HRownik when the platform box is unchecked", async () => {
    const memberId = await createTestMember("Jan Kowalski", "inactive");
    await db
      .update(member)
      .set({ githubUsername: "jan" })
      .where(eq(member.id, memberId));
    await scanGithub();

    await change(memberId, setStatus(memberId, "new"), false);

    expect(world.writes).toEqual([]);
    expect(await db.query.accessOperation.findMany()).toEqual([]);
    const stored = await db.query.member.findFirst({
      where: eq(member.id, memberId),
    });
    expect(stored?.status).toBe("new");
    const discrepancies = await getDiscrepancies({
      provider: "github",
      memberId,
    });
    expect(discrepancies.map(({ kind }) => kind)).toEqual(["missing_access"]);
  });

  it("rejects a preview that is out of date", async () => {
    const memberId = await createTestMember("Jan Kowalski", "inactive");
    await db
      .update(member)
      .set({ githubUsername: "jan" })
      .where(eq(member.id, memberId));
    await scanGithub();
    const github = await preview(memberId, setStatus(memberId, "new"));

    // Someone invites the account before the preview is approved.
    world.members.set(10, "member");
    await scanGithub();

    await expect(
      commitWithAccessChanges(setStatus(memberId, "new"), {
        memberIds: [memberId],
        permissions: board,
        approved: { github: { apply: true, fingerprint: github.fingerprint } },
        origin: "member.update",
      }),
    ).rejects.toThrow(STALE_PREVIEW_MESSAGE);
    expect(world.writes).toEqual([]);
  });

  it("explains a failed invitation caused by two-factor authentication", async () => {
    const memberId = await createTestMember("Jan Kowalski", "inactive");
    await db
      .update(member)
      .set({ githubUsername: "jan" })
      .where(eq(member.id, memberId));
    await scanGithub();
    world.failNextWrite.push(
      requestError(422, {
        message: "Validation Failed",
        errors: [{ message: "Invitee needs two-factor authentication" }],
      }),
    );

    const { execution } = await change(memberId, setStatus(memberId, "new"));

    expect(execution).toEqual([
      expect.objectContaining({
        status: "failed",
        error: expect.stringContaining("2FA") as unknown,
      }),
    ]);
    const [operation] = await db.query.accessOperation.findMany();
    expect(operation).toMatchObject({ status: "failed", attempts: 1 });
    const [event] = await db.query.accessEvent.findMany({
      where: eq(accessEvent.result, "error"),
    });
    expect(event.detail).toContain("2FA");

    // GitHub reports the failed invitation on the next scan.
    world.failedInvitations.push({
      id: 900,
      userId: 10,
      reason: "Two factor authentication is required",
    });
    await scanGithub();
    const discrepancies = await getDiscrepancies({
      provider: "github",
      memberId,
    });
    expect(discrepancies).toEqual([
      expect.objectContaining({
        kind: "invite_failed",
        actual: expect.objectContaining({
          state: "invite_failed",
          detail: expect.stringContaining("2FA") as unknown,
        }) as unknown,
        operations: [expect.objectContaining({ kind: "invite" })],
      }),
    ]);
  });

  it("never plans or executes the removal of an organization owner", async () => {
    addMember(world, 1, "owner", "admin");
    const memberId = await createTestMember("Właściciel", "active");
    await db
      .update(member)
      .set({ githubUsername: "owner" })
      .where(eq(member.id, memberId));
    await scanGithub();

    const github = await preview(memberId, setStatus(memberId, "inactive"));
    expect(github.operations).toEqual([]);

    // A stale operation that slipped through is refused by the provider.
    const result = await githubAccessProvider.execute(
      {
        id: "op",
        attempt: 1,
        actual: null,
        provider: "github",
        kind: "remove_from_platform",
        target: ORG,
        account: {
          accountId: null,
          externalId: "1",
          handle: "owner",
          displayName: null,
        },
        memberId,
        level: null,
        previousLevel: null,
        grantee: null,
        precondition: null,
        requires: "board",
        reasons: [],
      },
      { triggeredByMemberId: null },
    );
    expect(result).toMatchObject({ status: "failed", retryable: false });
    expect(world.members.has(1)).toBe(true);
    expect(world.writes).toEqual([]);
  });

  it("keeps a failed removal retryable after the member is deleted", async () => {
    addMember(world, 10, "jan");
    putInTeam(world, 5, 10);
    const memberId = await createTestMember("Jan Kowalski", "active");
    await db
      .update(member)
      .set({ githubUsername: "jan" })
      .where(eq(member.id, memberId));
    await scanGithub();
    world.failNextWrite.push(requestError(403, { message: "Forbidden" }));
    const remove = async (tx: Transaction) => {
      await tx.delete(member).where(eq(member.id, memberId));
    };

    const { operations, execution } = await change(memberId, remove);

    // The org removal takes the team membership with it.
    expect(describeOps(operations)).toEqual([
      "remove_from_platform github_org",
    ]);
    expect(execution).toEqual([
      expect.objectContaining({
        status: "failed",
        error: expect.stringContaining("uprawnień") as unknown,
      }),
    ]);
    expect(
      await db.query.member.findFirst({ where: eq(member.id, memberId) }),
    ).toBeUndefined();
    const account = await accountOf("10");
    expect(account).toMatchObject({
      memberId: null,
      disposition: "unmatched",
    });
    expect(world.members.has(10)).toBe(true);
    const [row] = await db.query.accessOperation.findMany();
    expect(row.accountSnapshot).toMatchObject({
      externalId: "10",
      handle: "jan",
    });
    const all = await getDiscrepancies({ provider: "github" });
    const unknown = all.filter(({ kind }) => kind === "unknown_account");
    expect(unknown.map(({ account: shown }) => shown?.externalId)).toEqual([
      "10",
    ]);
  });

  it("defers a rate-limited removal to the worker", async () => {
    addMember(world, 10, "jan");
    const memberId = await createTestMember("Jan Kowalski", "active");
    await db
      .update(member)
      .set({ githubUsername: "jan" })
      .where(eq(member.id, memberId));
    await scanGithub();
    world.failNextWrite.push(new GithubRateLimitError(120_000));

    const before = Date.now();
    const { execution } = await change(
      memberId,
      setStatus(memberId, "inactive"),
    );

    expect(execution.map(({ status }) => status)).toEqual(["pending"]);
    const [pending] = await db.query.accessOperation.findMany();
    expect(pending.status).toBe("pending");
    expect(pending.lastError).toContain("Limit zapytań");
    expect(pending.nextAttemptAt?.getTime()).toBeGreaterThanOrEqual(
      before + 119_000,
    );
    expect(world.members.has(10)).toBe(true);

    // Not due yet: the worker leaves it alone.
    expect(await runAccessWorker()).toMatchObject({ batches: 0 });

    await db
      .update(accessOperation)
      .set({ nextAttemptAt: new Date(Date.now() - 1000) })
      .where(eq(accessOperation.id, pending.id));
    await runAccessWorker();

    const [done] = await db.query.accessOperation.findMany();
    expect(done).toMatchObject({ status: "succeeded", attempts: 2 });
    expect(world.members.has(10)).toBe(false);
  });

  it("treats a removal GitHub already did as done without writing", async () => {
    addMember(world, 10, "jan");
    const memberId = await createTestMember("Jan Kowalski", "active");
    await db
      .update(member)
      .set({ githubUsername: "jan" })
      .where(eq(member.id, memberId));
    await scanGithub();
    // The member left on their own after the last scan.
    world.members.delete(10);

    const { execution } = await change(
      memberId,
      setStatus(memberId, "inactive"),
    );

    expect(execution.map(({ status }) => status)).toEqual(["succeeded"]);
    expect(world.writes).toEqual([]);
    expect(await holdingsOf("10")).toEqual([]);
  });
});
