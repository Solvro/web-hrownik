import { beforeEach, describe, expect, it, vi } from "vitest";

import { createAccessRule, previewCreateAccessRule } from "@/actions/access";
import { registerGoogleDrive } from "@/actions/google-drive";
import { db } from "@/db";
import { member, memberEmail } from "@/db/schema/members";
import { googleDriveProvider } from "@/lib/access/providers/google-drive";
import { runAccessScan } from "@/lib/access/scan";
import { listIntegrationProviders } from "@/lib/access/views";

import { resetAccessTables } from "./access-helpers";
import { getAdminMemberId, resetMembersAndSections } from "./helpers";

// Empty values count as unset, whatever the shell has.
vi.hoisted(() => {
  vi.stubEnv("GOOGLE_SERVICE_ACCOUNT_EMAIL", "");
  vi.stubEnv("GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY", "");
});

vi.mock("@/lib/current-member", () => ({
  getCurrentMember: async () => ({ id: await getAdminMemberId() }),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

describe("google drive without a service account", () => {
  beforeEach(async () => {
    await resetMembersAndSections();
    await resetAccessTables();
  });

  it("does nothing at all", async () => {
    const [created] = await db
      .insert(member)
      .values({ fullName: "Jan Kowalski", status: "active" })
      .returning();
    await db.insert(memberEmail).values({
      memberId: created.id,
      email: "272001@student.pwr.edu.pl",
      kind: "login",
    });
    const request = vi.spyOn(globalThis, "fetch");
    const rule = {
      provider: "google_drive" as const,
      subjectType: "member_status" as const,
      subjectId: "",
      statuses: ["active" as const],
      targetKind: "drive" as const,
      targetId: "0AMainDrive0000001",
      targetLabel: "Solvro",
      accessLevel: "writer",
    };

    expect(listIntegrationProviders().map(({ key }) => key)).not.toContain(
      "google_drive",
    );
    await expect(runAccessScan(googleDriveProvider)).resolves.toMatchObject({
      status: "failed",
      error: "Integracja Dysk Google nie jest skonfigurowana.",
    });
    await expect(googleDriveProvider.getHealth()).resolves.toMatchObject({
      status: "unconfigured",
    });
    await expect(previewCreateAccessRule(rule)).resolves.toMatchObject({
      providers: [],
    });
    await expect(
      registerGoogleDrive({ link: "0AMainDrive0000001" }),
    ).rejects.toThrow("nie jest skonfigurowana");

    await createAccessRule(rule).catch(() => null);
    await expect(db.query.externalAccount.findMany()).resolves.toEqual([]);
    expect(request).not.toHaveBeenCalled();
  });
});
