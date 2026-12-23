import { and, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  applyAccessActions,
  commitAccountLink,
  createAccessRule,
  deleteAccessRule,
  previewAccountLink,
  previewCreateAccessRule,
  previewUpdateAccessRule,
  runScanNow,
  unlinkExternalAccount,
  updateAccessRule,
} from "@/actions/access";
import {
  registerGoogleDrive,
  unregisterGoogleDrive,
} from "@/actions/google-drive";
import { deleteMember, previewDeleteMember } from "@/actions/members";
import { db } from "@/db";
import {
  accessEvent,
  accessRule,
  accessScan,
  accessTarget,
  externalAccount,
} from "@/db/schema/access";
import { member, memberEmail } from "@/db/schema/members";
import { listMissingDefaultRules } from "@/lib/access/default-rules";
import { getDiscrepancies } from "@/lib/access/discrepancies";
import {
  commitWithAccessChanges,
  previewAccessChanges,
} from "@/lib/access/operations";
import type { AccessApprovals, AccessPreview } from "@/lib/access/operations";
import { googleDriveProvider } from "@/lib/access/providers/google-drive";
import { getFailedDriveScan } from "@/lib/access/providers/google-drive-scan";
import type { ExecutableOperation } from "@/lib/access/providers/types";
import { runAccessScan } from "@/lib/access/scan";
import { listExternalAccounts } from "@/lib/access/views";
import { getMemberPermissions } from "@/lib/permissions";
import type { MemberStatus } from "@/lib/schemas/members";

import {
  SERVICE_ACCOUNT,
  addDrive,
  failRequest,
  fakeDrive,
  fakeDriveFetch,
  resetFakeDrive,
  roleOf,
  shareWith,
  unshare,
} from "../fixtures/fake-google-drive";
import { membershipsOf, resetAccessTables } from "./access-helpers";
import { getAdminMemberId, resetMembersAndSections } from "./helpers";

const actor = vi.hoisted(() => ({ memberId: null as string | null }));

// A throwaway key, escaped the way it is stored in an env file.
await vi.hoisted(async () => {
  const { generateKeyPairSync } = await import("node:crypto");
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  vi.stubEnv(
    "GOOGLE_SERVICE_ACCOUNT_EMAIL",
    "hrownik@solvro-test.iam.gserviceaccount.com",
  );
  vi.stubEnv(
    "GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY",
    privateKey.replaceAll("\n", String.raw`\n`),
  );
});

vi.mock("@/lib/current-member", () => ({
  getCurrentMember: async () => ({
    id: actor.memberId ?? (await getAdminMemberId()),
  }),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const MAIN = "0AMainDrive0000001";
const FINANCE = "0AFinanceDrive00002";
const link = (id: string) => `https://drive.google.com/drive/folders/${id}`;
const JAN = "272001@student.pwr.edu.pl";

const provider = googleDriveProvider;
const drive = (id: string) =>
  ({ provider: "google_drive", kind: "drive", id }) as const;

async function board() {
  return getMemberPermissions(await getAdminMemberId());
}

async function createPerson(
  fullName: string,
  options: {
    status?: MemberStatus;
    email?: string;
    studentIndex?: string;
  } = {},
): Promise<string> {
  const [created] = await db
    .insert(member)
    .values({
      fullName,
      status: options.status ?? "active",
      studentIndex: options.studentIndex ?? null,
    })
    .returning();
  if (options.email !== undefined) {
    await db
      .insert(memberEmail)
      .values({ memberId: created.id, email: options.email, kind: "login" });
  }
  return created.id;
}

async function accountOf(email: string) {
  const account = await db.query.externalAccount.findFirst({
    where: and(
      eq(externalAccount.provider, "google_drive"),
      eq(externalAccount.externalId, email),
    ),
  });
  if (account === undefined) {
    throw new Error(`no account ${email}`);
  }
  return account;
}

const approveAll = (preview: AccessPreview): AccessApprovals =>
  Object.fromEntries(
    preview.providers.map(({ key, fingerprint }) => [
      key,
      { apply: true, fingerprint },
    ]),
  );

const summary = (preview: AccessPreview) =>
  preview.providers.flatMap(({ operations }) =>
    operations.map(({ kind, account, target, level }) =>
      [kind, account?.externalId, target.id, level ?? "-"].join(" "),
    ),
  );

const ruleInput = (driveId: string, accessLevel = "writer") => ({
  provider: "google_drive" as const,
  subjectType: "member_status" as const,
  subjectId: "",
  statuses: ["new", "active", "honorary"] as MemberStatus[],
  targetKind: "drive" as const,
  targetId: driveId,
  targetLabel: "Dysk",
  accessLevel,
});

/** Adds a rule, applying the diff it produces. */
async function addRule(driveId: string, accessLevel = "writer") {
  const input = ruleInput(driveId, accessLevel);
  const preview = await previewCreateAccessRule(input);
  const created = await createAccessRule(input, approveAll(preview));
  return { preview, ...created };
}

async function changeStatus(memberId: string, status: MemberStatus) {
  const permissions = await board();
  const mutate = async (
    tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  ) => {
    await tx.update(member).set({ status }).where(eq(member.id, memberId));
  };
  const scope = { memberIds: [memberId], permissions };
  const preview = await previewAccessChanges(mutate, scope);
  await commitWithAccessChanges(mutate, {
    ...scope,
    approved: approveAll(preview),
    origin: "member.update",
  });
  return preview;
}

async function accountMemberships(email: string) {
  const { id } = await accountOf(email);
  return membershipsOf(id);
}

async function unlinkAddress(email: string) {
  const { id } = await accountOf(email);
  await unlinkExternalAccount(id);
}

const executableFor = (
  kind: ExecutableOperation["kind"],
  level: string | null,
  externalId = JAN,
): ExecutableOperation => ({
  id: "operation",
  attempt: 1,
  actual: null,
  provider: "google_drive",
  kind,
  target: drive(MAIN),
  level,
  previousLevel: null,
  memberId: null,
  account: {
    accountId: "unused",
    externalId,
    handle: externalId,
    displayName: null,
  },
  grantee: null,
  precondition: null,
  reasons: [],
  requires: "board",
});

const run = async (operation: ExecutableOperation) =>
  provider.execute(operation, { triggeredByMemberId: null });

async function discrepancies() {
  return getDiscrepancies({ provider: "google_drive" });
}

describe("google drive sync", () => {
  beforeEach(async () => {
    await resetMembersAndSections();
    await resetAccessTables();
    // The seeded administrator has no student address and would only add
    // noise to drive diffs.
    await db
      .update(member)
      .set({ status: "inactive" })
      .where(eq(member.id, await getAdminMemberId()));
    resetFakeDrive();
    vi.stubGlobal("fetch", fakeDriveFetch);
    actor.memberId = null;
    addDrive(MAIN, "Solvro");
    addDrive(FINANCE, "Finanse");
  });

  afterAll(async () => {
    // Test files share the database.
    await db
      .update(member)
      .set({ status: "active" })
      .where(eq(member.id, await getAdminMemberId()));
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  describe("adding drives", () => {
    it("adds a drive from its link and reads its members at once", async () => {
      shareWith(MAIN, "Ktos@Example.com", "reader");

      await expect(registerGoogleDrive({ link: link(MAIN) })).resolves.toEqual({
        name: "Solvro",
      });

      const account = await accountOf("ktos@example.com");
      expect(await membershipsOf(account.id)).toEqual([`drive:${MAIN}:member`]);
      expect(await db.query.accessTarget.findMany()).toMatchObject([
        { externalId: MAIN, label: "Solvro", manageable: true },
      ]);
      expect(fakeDrive.calls).toEqual([]);
    });

    it("refuses drives it can't manage, unknown ones and duplicates", async () => {
      addDrive("0AReaderOnly000003", "Cudzy", "reader");

      await expect(
        registerGoogleDrive({ link: "0AReaderOnly000003" }),
      ).rejects.toThrow("nie jako Menedżer");
      await expect(
        registerGoogleDrive({ link: "0ANoSuchDrive00004" }),
      ).rejects.toThrow(SERVICE_ACCOUNT);
      await registerGoogleDrive({ link: MAIN });
      await expect(registerGoogleDrive({ link: MAIN })).rejects.toThrow(
        "już dodany",
      );
    });

    it("is for the board only", async () => {
      await registerGoogleDrive({ link: MAIN });
      const [{ id }] = await db.query.accessTarget.findMany();
      actor.memberId = await createPerson("Zwykły Członek");

      await expect(registerGoogleDrive({ link: FINANCE })).rejects.toThrow(
        "Tylko zarząd",
      );
      await expect(unregisterGoogleDrive(id)).rejects.toThrow("Tylko zarząd");
      await expect(runScanNow("google_drive")).rejects.toThrow();
      await expect(previewCreateAccessRule(ruleInput(MAIN))).rejects.toThrow();
      await expect(
        previewAccountLink(
          {
            newAccount: {
              provider: "google_drive",
              externalId: "x@example.com",
              handle: null,
              displayName: null,
            },
          },
          actor.memberId,
        ),
      ).rejects.toThrow();
    });

    it("forgets a removed drive without touching it", async () => {
      await createPerson("Jan Kowalski", { email: JAN });
      await registerGoogleDrive({ link: MAIN });
      await addRule(MAIN);
      const [{ id }] = await db.query.accessTarget.findMany();
      fakeDrive.calls = [];

      await unregisterGoogleDrive(id);

      expect(fakeDrive.calls).toEqual([]);
      expect(roleOf(MAIN, JAN)).toBe("writer");
      expect(await db.query.accessRule.findMany()).toEqual([]);
      expect(await discrepancies()).toEqual([]);
      expect(await accountMemberships(JAN)).toEqual([]);
    });
  });

  describe("scanning", () => {
    beforeEach(async () => {
      await registerGoogleDrive({ link: MAIN });
      await registerGoogleDrive({ link: FINANCE });
    });

    it("reads every page and keeps shared access apart", async () => {
      fakeDrive.pageSize = 2;
      for (const name of ["a", "b", "c", "d"]) {
        shareWith(MAIN, `${name}@example.com`, "reader");
      }
      shareWith(MAIN, "zarzad@solvro.pl", "writer", { type: "group" });
      shareWith(MAIN, "", "reader", {
        type: "domain",
        emailAddress: undefined,
        domain: "solvro.pl",
      });

      await runScanNow("google_drive");

      const listed = await listExternalAccounts("google_drive", await board());
      expect(new Set(listed.map(({ handle }) => handle))).toEqual(
        new Set([
          "a@example.com",
          "b@example.com",
          "c@example.com",
          "d@example.com",
          SERVICE_ACCOUNT,
        ]),
      );
      const target = await db.query.accessTarget.findFirst({
        where: eq(accessTarget.externalId, MAIN),
      });
      expect(target?.metadata).toEqual({
        sharedAccess: [
          { type: "group", name: "zarzad@solvro.pl", role: "writer" },
          { type: "domain", name: "solvro.pl", role: "reader" },
        ],
      });
      expect(await accountOf(SERVICE_ACCOUNT)).toMatchObject({ isBot: true });
    });

    it("keeps the previous snapshot when one drive can't be read", async () => {
      shareWith(MAIN, "a@example.com");
      await runScanNow("google_drive");
      shareWith(MAIN, "b@example.com");
      unshare(FINANCE, SERVICE_ACCOUNT);

      const outcome = await runAccessScan(provider);

      expect(outcome).toMatchObject({ status: "failed" });
      expect(outcome.status === "failed" && outcome.error).toContain("Finanse");
      await expect(accountOf("b@example.com")).rejects.toThrow("no account");
      const failed = await db.query.accessScan.findMany({
        where: eq(accessScan.status, "failed"),
      });
      expect(failed).toHaveLength(1);
      await expect(provider.getHealth()).resolves.toMatchObject({
        status: "degraded",
      });
    });

    it("lets the board drop a drive that no longer exists", async () => {
      shareWith(MAIN, "a@example.com");
      fakeDrive.drives.delete(FINANCE);

      const outcome = await runAccessScan(provider);

      const error = outcome.status === "failed" ? outcome.error : "";
      expect(error).toContain("dysku „Finanse”");
      expect(error).toContain(`${SERVICE_ACCOUNT} jako Menedżera`);
      expect(error).toContain("„Usuń z HRownika”");
      const health = await provider.getHealth();
      expect(health.checks.filter(({ ok }) => !ok)).toMatchObject([
        { key: FINANCE, label: "Dysk „Finanse”" },
      ]);

      const gone = await db.query.accessTarget.findFirst({
        where: eq(accessTarget.externalId, FINANCE),
      });
      await expect(getFailedDriveScan()).resolves.toContain("Finanse");

      await unregisterGoogleDrive(gone?.id ?? "");

      await expect(getFailedDriveScan()).resolves.toBeNull();
      await expect(runAccessScan(provider)).resolves.toMatchObject({
        status: "succeeded",
      });
      await expect(accountOf("a@example.com")).resolves.toBeDefined();
    });

    it("waits out a rate limit", async () => {
      failRequest(/permissions/u, 403, {
        reason: "userRateLimitExceeded",
        retryAfter: 1,
      });

      await expect(runAccessScan(provider)).resolves.toMatchObject({
        status: "succeeded",
      });
    });

    it("never suggests removing managers or its own account", async () => {
      shareWith(MAIN, "szef@example.com", "organizer");
      shareWith(MAIN, "obcy@example.com", "writer");
      await runScanNow("google_drive");

      const found = await discrepancies();
      const unknown = found.filter(({ kind }) => kind === "unknown_account");
      expect(
        unknown.flatMap(({ operations }) =>
          operations.map(({ account }) => account?.externalId),
        ),
      ).toEqual(["obcy@example.com"]);
    });

    it("removes an unknown address from each drive once confirmed", async () => {
      shareWith(MAIN, "obcy@example.com", "writer");
      shareWith(FINANCE, "obcy@example.com", "reader");
      await runScanNow("google_drive");
      const found = await discrepancies();
      const unknown = found.find(
        ({ account }) => account?.externalId === "obcy@example.com",
      );
      expect(unknown?.operations.map(({ kind }) => kind)).toEqual([
        "remove",
        "remove",
      ]);
      expect(fakeDrive.calls).toEqual([]);

      const result = await applyAccessActions(
        (unknown?.operations ?? []).map((operation) => ({
          provider: operation.provider,
          kind: operation.kind,
          targetKind: operation.target.kind,
          targetId: operation.target.id,
          accountId: operation.account?.accountId ?? null,
          memberId: operation.memberId,
        })),
      );

      expect(result.rejected).toEqual([]);
      expect(roleOf(MAIN, "obcy@example.com")).toBeNull();
      expect(roleOf(FINANCE, "obcy@example.com")).toBeNull();
    });
  });

  describe("members and rules", () => {
    beforeEach(async () => {
      await registerGoogleDrive({ link: MAIN });
    });

    it("offers the default rule until the board decides about it", async () => {
      await expect(
        listMissingDefaultRules(await board(), "google_drive"),
      ).resolves.toMatchObject([{ targetId: MAIN, accessLevel: "writer" }]);
      const { id } = await addRule(MAIN);
      await deleteAccessRule(id);

      await expect(
        listMissingDefaultRules(await board(), "google_drive"),
      ).resolves.toEqual([]);
    });

    it("suggests editor access for new, active and honorary members", async () => {
      await expect(provider.defaultRules()).resolves.toMatchObject([
        {
          subjectType: "member_status",
          statuses: ["new", "active", "honorary"],
          target: drive(MAIN),
          level: "writer",
        },
      ]);
    });

    it("shares with the student address once the diff is confirmed", async () => {
      const memberId = await createPerson("Jan Kowalski", { email: JAN });
      const preview = await previewCreateAccessRule(ruleInput(MAIN));
      expect(summary(preview)).toEqual([`add ${JAN} ${MAIN} writer`]);
      // A preview saves and changes nothing.
      expect(await db.query.externalAccount.findMany()).toHaveLength(1);
      expect(fakeDrive.calls).toEqual([]);

      await createAccessRule(ruleInput(MAIN), approveAll(preview));

      expect(fakeDrive.calls).toEqual([
        `create ${MAIN} ${JAN} writer notify=true`,
      ]);
      expect(await accountOf(JAN)).toMatchObject({
        memberId,
        linkSource: "matched",
      });
      expect(await discrepancies()).toEqual([]);
    });

    it("leaves the drive alone when the diff is not applied", async () => {
      await createPerson("Jan Kowalski", { email: JAN });

      await createAccessRule(ruleInput(MAIN));

      expect(fakeDrive.calls).toEqual([]);
      expect(await discrepancies()).toMatchObject([{ kind: "missing_access" }]);
    });

    it("refuses a stale preview", async () => {
      await createPerson("Jan Kowalski", { email: JAN });
      const preview = await previewCreateAccessRule(ruleInput(MAIN));
      await createPerson("Anna Nowak", {
        email: "272002@student.pwr.edu.pl",
      });

      await expect(
        createAccessRule(ruleInput(MAIN), approveAll(preview)),
      ).rejects.toThrow();

      expect(fakeDrive.calls).toEqual([]);
      expect(await db.query.accessRule.findMany()).toEqual([]);
    });

    it("links an address already on the drive instead of adding one", async () => {
      shareWith(MAIN, "jan@gmail.com", "writer");
      const memberId = await createPerson("Jan Kowalski", {
        email: "jan@gmail.com",
      });

      await runScanNow("google_drive");

      expect(await accountOf("jan@gmail.com")).toMatchObject({ memberId });
    });

    it("does not link an address again after the board unlinked it", async () => {
      shareWith(MAIN, JAN, "writer");
      await createPerson("Jan Kowalski", { email: JAN });
      await runScanNow("google_drive");
      await unlinkAddress(JAN);

      await runScanNow("google_drive");

      expect(await accountOf(JAN)).toMatchObject({ memberId: null });
    });

    it("does not propose an address that is ignored or taken", async () => {
      await createPerson("Jan Kowalski", { studentIndex: "272001" });
      await createPerson("Anna Nowak", { studentIndex: "272002" });
      await db.insert(externalAccount).values([
        {
          provider: "google_drive",
          externalId: JAN,
          disposition: "ignored",
        },
        {
          provider: "google_drive",
          externalId: "272002@student.pwr.edu.pl",
          memberId: await createPerson("Ewa Lis"),
          disposition: "linked",
          linkSource: "manual",
        },
      ]);
      await createAccessRule(ruleInput(MAIN));

      const found = await discrepancies();

      expect(
        found.filter(({ details }) => details?.proposedIdentity !== undefined),
      ).toEqual([]);
    });

    it("proposes the index address and waits for the board", async () => {
      const memberId = await createPerson("Jan Kowalski", {
        studentIndex: "272001",
      });
      await addRule(MAIN);
      expect(fakeDrive.calls).toEqual([]);
      expect(await discrepancies()).toMatchObject([
        {
          kind: "missing_identity",
          memberId,
          details: { proposedIdentity: JAN },
        },
      ]);

      const input = {
        newAccount: {
          provider: "google_drive" as const,
          externalId: JAN.toUpperCase(),
          handle: null,
          displayName: null,
        },
      };
      const preview = await previewAccountLink(input, memberId);
      expect(summary(preview)).toEqual([`add ${JAN} ${MAIN} writer`]);
      await commitAccountLink(input, memberId, approveAll(preview));

      expect(roleOf(MAIN, JAN)).toBe("writer");
      expect(await discrepancies()).toEqual([]);
      const events = await db.query.accessEvent.findMany({
        where: eq(accessEvent.action, "link"),
      });
      expect(events).toHaveLength(1);
    });

    it("takes access away on leaving and gives it back on return", async () => {
      const memberId = await createPerson("Jan Kowalski", { email: JAN });
      await addRule(MAIN);

      const leaving = await changeStatus(memberId, "inactive");
      expect(summary(leaving)).toEqual([`remove ${JAN} ${MAIN} -`]);
      expect(roleOf(MAIN, JAN)).toBeNull();

      const returning = await changeStatus(memberId, "active");
      expect(summary(returning)).toEqual([`add ${JAN} ${MAIN} writer`]);
      expect(roleOf(MAIN, JAN)).toBe("writer");
    });

    it("moves access when the board sets another address", async () => {
      const memberId = await createPerson("Jan Kowalski", { email: JAN });
      await addRule(MAIN);
      const input = {
        newAccount: {
          provider: "google_drive" as const,
          externalId: "jan@gmail.com",
          handle: null,
          displayName: null,
        },
      };

      const preview = await previewAccountLink(input, memberId);
      expect(summary(preview).toSorted((a, b) => a.localeCompare(b))).toEqual([
        `add jan@gmail.com ${MAIN} writer`,
        `remove ${JAN} ${MAIN} -`,
      ]);
      await commitAccountLink(input, memberId, approveAll(preview));

      expect(roleOf(MAIN, "jan@gmail.com")).toBe("writer");
      expect(roleOf(MAIN, JAN)).toBeNull();
      // The old address stays unlinked after the next scan too.
      await runScanNow("google_drive");
      expect(await accountOf(JAN)).toMatchObject({ memberId: null });
    });

    it("takes access away when the member is deleted", async () => {
      const memberId = await createPerson("Jan Kowalski", { email: JAN });
      await addRule(MAIN);

      const preview = await previewDeleteMember(memberId);
      expect(summary(preview)).toEqual([`remove ${JAN} ${MAIN} -`]);
      // The action redirects to the member list when everything went through.
      await expect(deleteMember(memberId, approveAll(preview))).rejects.toThrow(
        "NEXT_REDIRECT",
      );

      expect(roleOf(MAIN, JAN)).toBeNull();
    });

    it("changes the level when the rule changes", async () => {
      await createPerson("Jan Kowalski", { email: JAN });
      const { id } = await addRule(MAIN);
      const input = ruleInput(MAIN, "commenter");

      const preview = await previewUpdateAccessRule(id, input);
      expect(summary(preview)).toEqual([`set_level ${JAN} ${MAIN} commenter`]);
      await updateAccessRule(id, input, approveAll(preview));

      expect(roleOf(MAIN, JAN)).toBe("commenter");
    });

    it("leaves a manager's role as it is", async () => {
      shareWith(MAIN, JAN, "organizer");
      const memberId = await createPerson("Jan Kowalski", { email: JAN });
      await runScanNow("google_drive");

      const { preview } = await addRule(MAIN);
      expect(summary(preview)).toEqual([]);
      expect(summary(await changeStatus(memberId, "inactive"))).toEqual([]);
      expect(roleOf(MAIN, JAN)).toBe("organizer");
    });

    it("reports a failed share without losing the rest", async () => {
      await createPerson("Jan Kowalski", { email: JAN });
      failRequest(/^POST/u, 400, { reason: "invalidSharingRequest" });

      const { executions } = await addRule(MAIN);

      expect(executions[0].operations).toMatchObject([{ status: "failed" }]);
      expect(JSON.stringify(executions)).toContain(
        "Google nie pozwolił udostępnić",
      );
      expect(await db.select().from(accessRule)).toHaveLength(1);
    });
  });

  describe("executing against the current state", () => {
    beforeEach(async () => {
      await registerGoogleDrive({ link: MAIN });
      fakeDrive.calls = [];
    });

    it("is idempotent", async () => {
      await run(executableFor("add", "writer"));
      await expect(run(executableFor("add", "writer"))).resolves.toMatchObject({
        status: "succeeded",
      });
      await run(executableFor("remove", null));
      await expect(run(executableFor("remove", null))).resolves.toMatchObject({
        status: "succeeded",
      });

      expect(fakeDrive.calls).toEqual([
        `create ${MAIN} ${JAN} writer notify=true`,
        `delete ${MAIN} ${JAN}`,
      ]);
    });

    it("never takes anything from a manager or itself", async () => {
      shareWith(MAIN, JAN, "organizer");

      for (const change of [
        executableFor("remove", null),
        executableFor("set_level", "reader"),
      ]) {
        await expect(run(change)).resolves.toMatchObject({
          status: "failed",
          retryable: false,
        });
      }
      await expect(
        run(executableFor("remove", null, SERVICE_ACCOUNT)),
      ).resolves.toMatchObject({ status: "failed" });
      await run(executableFor("add", "reader"));

      expect(fakeDrive.calls).toEqual([]);
    });

    it.each([
      { name: "a server error after adding", status: 500, applied: true },
      { name: "a server error without adding", status: 503, applied: false },
      { name: "a lost response", status: 0, applied: true },
    ])("adds only once after $name", async ({ status, applied }) => {
      failRequest(/^POST/u, status, { applied });

      await expect(run(executableFor("add", "writer"))).resolves.toMatchObject({
        status: "succeeded",
      });

      expect(fakeDrive.calls).toEqual([
        `create ${MAIN} ${JAN} writer notify=true`,
      ]);
    });

    it("counts a higher level as already added", async () => {
      shareWith(MAIN, JAN, "fileOrganizer");

      await expect(
        provider.readLiveState?.(executableFor("add", "writer")),
      ).resolves.toBe("applied");
      await expect(
        provider.readLiveState?.(executableFor("set_level", "writer")),
      ).resolves.toBe("not_applied");
    });

    it("marks an exhausted rate limit as worth retrying", async () => {
      failRequest(/^GET .*permissions/u, 429, { retryAfter: 120 });

      await expect(run(executableFor("add", "writer"))).resolves.toMatchObject({
        status: "failed",
        retryable: true,
        retryAfterMs: 120_000,
      });
    });

    it("tells whether the drive already matches", async () => {
      await expect(
        provider.readLiveState?.(executableFor("add", "writer")),
      ).resolves.toBe("not_applied");
      shareWith(MAIN, JAN, "writer");
      await expect(
        provider.readLiveState?.(executableFor("add", "writer")),
      ).resolves.toBe("applied");
    });
  });
});
