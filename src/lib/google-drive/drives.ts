import { and, eq } from "drizzle-orm";

import { db } from "@/db";
import {
  accessException,
  accessRule,
  accessTarget,
  externalMembership,
} from "@/db/schema/access";
import { recordAccessEvent } from "@/lib/access/audit";
import { withProviderLock } from "@/lib/access/locks";
import {
  describeReadFailure,
  listRegisteredDrives,
} from "@/lib/access/providers/google-drive-scan";
import { parseDriveId } from "@/lib/google-drive/drive-link";
import {
  GoogleDriveError,
  getServiceAccountEmail,
  getSharedDrive,
  isGoogleDriveConfigured,
} from "@/lib/integrations/google-drive";
import { OperationError } from "@/lib/operation-error";
import type { MemberPermissions } from "@/lib/permissions";
import { can } from "@/lib/permissions";

const LOCK_WAIT_MS = 5000;
const BUSY_MESSAGE =
  "Trwa skan albo wykonywanie operacji. Spróbuj ponownie za chwilę.";
const noSubject = { memberName: null, account: null };

function assertBoard(permissions: MemberPermissions) {
  if (!can(permissions, "integrations", "write")) {
    throw new OperationError(
      "forbidden",
      "Tylko zarząd może zarządzać integracjami.",
    );
  }
  if (!isGoogleDriveConfigured()) {
    throw new OperationError(
      "conflict",
      "Integracja z Dyskiem Google nie jest skonfigurowana.",
    );
  }
}

async function locked<T>(run: () => Promise<T>): Promise<T> {
  const outcome = await withProviderLock("google_drive", LOCK_WAIT_MS, run);
  if (!outcome.acquired) {
    throw new OperationError("conflict", BUSY_MESSAGE);
  }
  return outcome.value;
}

/** Adds an existing shared drive HRownik's account manages. */
export async function registerSharedDrive(
  permissions: MemberPermissions,
  link: string,
): Promise<{ name: string }> {
  assertBoard(permissions);
  const driveId = parseDriveId(link);
  if (driveId === null) {
    throw new OperationError(
      "invalid",
      "To nie wygląda na link do dysku współdzielonego.",
    );
  }
  let drive;
  try {
    drive = await getSharedDrive(driveId);
  } catch (error) {
    // Google answers the same for a wrong link and a drive we're not on.
    const notVisible =
      error instanceof GoogleDriveError &&
      !error.isRateLimit &&
      error.reason !== "accessNotConfigured" &&
      (error.status === 403 || error.status === 404);
    throw new OperationError(
      "invalid",
      notVisible
        ? `Nie widzę tego dysku. Wklej link do całego dysku współdzielonego (nie do folderu) i dodaj ${getServiceAccountEmail() ?? ""} jako Menedżera.`
        : describeReadFailure(error).message,
    );
  }
  if (!drive.canManageMembers) {
    throw new OperationError(
      "invalid",
      `Konto ${getServiceAccountEmail() ?? ""} jest na dysku „${drive.name}”, ale nie jako Menedżer. Zmień jego rolę i spróbuj ponownie.`,
    );
  }

  await locked(async () => {
    const registered = await listRegisteredDrives();
    if (registered.some(({ externalId }) => externalId === drive.id)) {
      throw new OperationError("conflict", "Ten dysk jest już dodany.");
    }
    const values = {
      label: drive.name,
      manageable: true,
      seenAt: new Date(),
      deletedAt: null,
    };
    await db.transaction(async (tx) => {
      await tx
        .insert(accessTarget)
        .values({
          provider: "google_drive",
          kind: "drive",
          externalId: drive.id,
          ...values,
        })
        .onConflictDoUpdate({
          target: [
            accessTarget.provider,
            accessTarget.kind,
            accessTarget.externalId,
          ],
          set: values,
        });
      await recordAccessEvent(tx, {
        provider: "google_drive",
        action: "target.register",
        targetKind: "drive",
        targetId: drive.id,
        subjectSnapshot: noSubject,
        detail: drive.name,
        triggeredByMemberId: permissions.memberId,
      });
    });
  });
  return { name: drive.name };
}

/**
 * Forgets a drive together with its rules and exceptions. Nothing changes on
 * the drive itself.
 */
export async function unregisterSharedDrive(
  permissions: MemberPermissions,
  targetRowId: string,
): Promise<void> {
  assertBoard(permissions);
  await locked(async () => {
    const drives = await listRegisteredDrives();
    const drive = drives.find(({ id }) => id === targetRowId);
    if (drive === undefined) {
      throw new OperationError("not_found", "Nie znaleziono dysku.");
    }
    await db.transaction(async (tx) => {
      for (const table of [accessRule, accessException, externalMembership]) {
        await tx
          .delete(table)
          .where(
            and(
              eq(table.provider, "google_drive"),
              eq(table.targetKind, "drive"),
              eq(table.targetId, drive.externalId),
            ),
          );
      }
      // The row stays, so that the history keeps the drive's name.
      await tx
        .update(accessTarget)
        .set({ deletedAt: new Date(), seenAt: null })
        .where(eq(accessTarget.id, drive.id));
      await recordAccessEvent(tx, {
        provider: "google_drive",
        action: "target.unregister",
        targetKind: "drive",
        targetId: drive.externalId,
        subjectSnapshot: noSubject,
        detail: drive.label,
        triggeredByMemberId: permissions.memberId,
      });
    });
  });
}
