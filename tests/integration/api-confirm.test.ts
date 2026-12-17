import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { db } from "@/db";
import { accessOperationBatch, accessRule } from "@/db/schema/access";
import { member } from "@/db/schema/members";
import type { PreparedChange } from "@/lib/access/prepared-change";
import {
  registerAccessProvider,
  unregisterAccessProvider,
} from "@/lib/access/providers/registry";
import { loadActor } from "@/lib/actor";
import { runConfirmedChange } from "@/lib/api/confirm";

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
import { getAdminMemberId, resetMembersAndSections } from "./helpers";

const ROLE = discordRole("active");

let provider: FakeProvider;
let memberId: string;
let accountId: string;

/** Activates the member, which grants them the Discord role. */
async function activation(): Promise<PreparedChange<null>> {
  return {
    actor: await loadActor(await getAdminMemberId(), "api"),
    origin: "member.update",
    memberIds: [memberId],
    mutate: async (tx) => {
      await tx
        .update(member)
        .set({ status: "active" })
        .where(eq(member.id, memberId));
      return null;
    },
  };
}

async function savedStatus() {
  const row = await db.query.member.findFirst({
    where: eq(member.id, memberId),
  });
  return row?.status;
}

async function fingerprint() {
  const preview = await runConfirmedChange(await activation());
  if (preview.status !== "confirmation_required") {
    throw new Error("Expected a preview.");
  }
  return preview.platforms[0].fingerprint;
}

describe("runConfirmedChange", () => {
  beforeEach(async () => {
    await resetAccessTables();
    await resetMembersAndSections();
    provider = createFakeProvider("discord", "guild");
    registerAccessProvider(provider);
    memberId = await createTestMember("Jan Nowak", "new");
    accountId = await linkAccount(provider, memberId, "1", [provider.root]);
    await insertRule(ROLE, {
      subjectType: "member_status",
      statuses: ["active"],
    });
  });

  afterEach(() => {
    unregisterAccessProvider("discord");
    vi.restoreAllMocks();
  });

  it("saves nothing until the platform change is decided", async () => {
    expect(await runConfirmedChange(await activation())).toMatchObject({
      status: "confirmation_required",
      platforms: [
        {
          platform: "discord",
          operations: [{ member: "Jan Nowak", destructive: false }],
          blocked: [],
        },
      ],
    });
    expect(await savedStatus()).toBe("new");
    expect(provider.executed).toHaveLength(0);
  });

  it("applies the confirmed plan, and repeating the call is harmless", async () => {
    const confirmation = {
      platforms: {
        discord: { apply: true as const, fingerprint: await fingerprint() },
      },
    };
    expect(
      await runConfirmedChange(await activation(), confirmation),
    ).toMatchObject({
      status: "saved",
      platforms: [{ platform: "discord", operations: [{ error: null }] }],
      notApplied: [],
    });
    expect(await savedStatus()).toBe("active");
    expect(await membershipsOf(accountId)).toContain(
      `discord_role:${ROLE.id}:member`,
    );
    const batch = await db.query.accessOperationBatch.findFirst();
    expect(batch?.origin).toBe("api.member.update");

    expect(
      await runConfirmedChange(await activation(), confirmation),
    ).toMatchObject({ status: "saved", platforms: [] });
    expect(await db.$count(accessOperationBatch)).toBe(1);
  });

  it("saves without the platform when told to, and says what was left", async () => {
    expect(
      await runConfirmedChange(await activation(), {
        platforms: { discord: { apply: false } },
      }),
    ).toMatchObject({
      status: "saved",
      platforms: [],
      notApplied: [{ platform: "discord", operations: [{}] }],
    });
    expect(await savedStatus()).toBe("active");
    expect(provider.executed).toHaveLength(0);
  });

  it("shows the new plan when the confirmed one is out of date", async () => {
    const old = await fingerprint();
    await insertRule(discordRole("extra"), {
      subjectType: "member_status",
      statuses: ["active"],
    });
    const result = await runConfirmedChange(await activation(), {
      platforms: { discord: { apply: true, fingerprint: old } },
    });
    expect(result).toMatchObject({
      status: "confirmation_required",
      platforms: [{ operations: [{}, {}] }],
    });
    expect(await savedStatus()).toBe("new");
  });

  it("returns a new preview when changes appear just before the commit", async () => {
    await db.delete(accessRule);
    const change = await activation();
    let runs = 0;
    const result = await runConfirmedChange({
      ...change,
      mutate: async (tx) => {
        runs += 1;
        // Committed elsewhere between the preview and the save.
        if (runs === 2) {
          await tx.insert(accessRule).values({
            provider: "discord",
            subjectType: "member_status",
            statuses: ["active"],
            targetKind: ROLE.kind,
            targetId: ROLE.id,
          });
        }
        return change.mutate(tx);
      },
    });
    // The rule was rolled back with the refused save, so the retry is clean.
    expect(result.status).toBe("saved");
    expect(runs).toBe(4);
    expect(provider.executed).toHaveLength(0);
  });

  it("doesn't expose raw platform errors", async () => {
    provider.respond = () => ({
      status: "failed",
      error: "TypeError: cannot read properties of undefined",
      retryable: false,
    });
    const result = await runConfirmedChange(await activation(), {
      platforms: {
        discord: { apply: true, fingerprint: await fingerprint() },
      },
    });
    expect(JSON.stringify(result)).not.toContain("TypeError");
    expect(result.status).toBe("saved");
  });
});
