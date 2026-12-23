import { and, asc, desc, eq, isNotNull, isNull } from "drizzle-orm";

import type { DatabaseExecutor } from "@/db";
import { db } from "@/db";
import { accessScan, accessTarget } from "@/db/schema/access";
import { normalizeGoogleEmail } from "@/lib/google-drive/emails";
import type { DrivePermission } from "@/lib/integrations/google-drive";
import {
  GoogleDriveError,
  getServiceAccountEmail,
  getSharedDrive,
  listPermissions,
} from "@/lib/integrations/google-drive";

import type { TargetRef } from "../types";
import type {
  ScanResult,
  ScanScope,
  ScannedAccount,
  ScannedMembership,
  ScannedTarget,
} from "./types";

export function driveTarget(driveId: string): TargetRef {
  return { provider: "google_drive", kind: "drive", id: driveId };
}

/**
 * Shared drives added to HRownik and not removed since. A row created only
 * by a rule for an unknown id has no `seenAt` and doesn't count.
 */
export async function listRegisteredDrives(executor: DatabaseExecutor = db) {
  return executor
    .select()
    .from(accessTarget)
    .where(
      and(
        eq(accessTarget.provider, "google_drive"),
        eq(accessTarget.kind, "drive"),
        isNull(accessTarget.deletedAt),
        isNotNull(accessTarget.seenAt),
      ),
    )
    .orderBy(asc(accessTarget.label));
}

/**
 * The newest scan's message, if it failed on a drive that is still
 * registered: the way out is on that drive's row.
 */
export async function getFailedDriveScan(): Promise<string | null> {
  const rows = await db
    .select({ status: accessScan.status, error: accessScan.error })
    .from(accessScan)
    .where(eq(accessScan.provider, "google_drive"))
    .orderBy(desc(accessScan.startedAt))
    .limit(1);
  const last = rows.at(0);
  const error = last?.status === "failed" ? last.error : null;
  if (error === null) {
    return null;
  }
  const drives = await listRegisteredDrives();
  return drives.some(({ label }) => error.includes(`„${label}”`))
    ? error
    : null;
}

/** Access not held by a single person; shown, never changed. */
export interface DriveSharedAccess {
  type: string;
  /** Group address or domain; empty for „anyone with the link". */
  name: string;
  role: string;
}

function isPerson(
  permission: DrivePermission,
): permission is DrivePermission & { emailAddress: string } {
  return permission.type === "user" && permission.emailAddress !== null;
}

function toAccount(
  permission: DrivePermission & { emailAddress: string },
): ScannedAccount {
  const email = normalizeGoogleEmail(permission.emailAddress);
  return {
    externalId: email,
    handle: email,
    displayName: permission.displayName,
    avatarUrl: permission.photoLink,
    // HRownik's own account is never suggested for removal.
    isBot: email === getServiceAccountEmail(),
    isOwner: false,
    matchHints:
      permission.displayName === null
        ? [{ field: "email", value: email, authoritative: false }]
        : [
            { field: "email", value: email, authoritative: false },
            {
              field: "fullName",
              value: permission.displayName,
              authoritative: false,
            },
          ],
    metadata: {},
  };
}

/** Polish message for a drive that couldn't be read. */
export function describeReadFailure(error: unknown, drive?: string): Error {
  if (!(error instanceof GoogleDriveError)) {
    return error instanceof Error ? error : new Error(String(error));
  }
  if (error.isAuthFailure) {
    return new Error(
      "Google odrzucił konto serwisowe. Sprawdź jego adres i klucz prywatny.",
    );
  }
  if (error.reason === "accessNotConfigured") {
    return new Error("W projekcie Google Cloud nie włączono Google Drive API.");
  }
  const prefix = drive === undefined ? "" : `Dysk „${drive}”: `;
  if (error.isRateLimit) {
    return new Error(
      `${prefix}Google ograniczył liczbę zapytań. Spróbuj ponownie za chwilę.`,
    );
  }
  if (error.status === 403 || error.status === 404) {
    const account = getServiceAccountEmail() ?? "konto serwisowe";
    if (drive === undefined) {
      return new Error(
        `HRownik nie ma dostępu do tego dysku. Dodaj ${account} jako Menedżera dysku.`,
      );
    }
    // One unreadable drive fails the whole scan, so say how to get out.
    return new Error(
      `HRownik nie ma dostępu do dysku „${drive}”. Dodaj z powrotem ${account} jako Menedżera dysku, a jeśli tego dysku już nie ma, kliknij przy nim „Usuń z HRownika”.`,
    );
  }
  return new Error(`${prefix}Dysk Google jest chwilowo niedostępny.`);
}

/**
 * Reads every registered drive. One drive that can't be read fails the whole
 * scan, so the previous complete snapshot stays.
 */
export async function scanGoogleDrive(scope: ScanScope): Promise<ScanResult> {
  const wanted =
    scope.kind === "accounts" ? new Set(scope.externalIds) : undefined;
  const accounts = new Map<string, ScannedAccount>();
  const memberships: ScannedMembership[] = [];
  const targets: ScannedTarget[] = [];

  for (const registered of await listRegisteredDrives()) {
    let drive;
    let permissions;
    try {
      drive = await getSharedDrive(registered.externalId);
      permissions = await listPermissions(registered.externalId);
    } catch (error) {
      throw describeReadFailure(error, registered.label);
    }
    const shared: DriveSharedAccess[] = [];
    for (const permission of permissions) {
      if (!isPerson(permission)) {
        shared.push({
          type: permission.type,
          name: permission.emailAddress ?? permission.domain ?? "",
          role: permission.role,
        });
        continue;
      }
      const account = toAccount(permission);
      if (wanted !== undefined && !wanted.has(account.externalId)) {
        continue;
      }
      accounts.set(account.externalId, account);
      memberships.push({
        accountExternalId: account.externalId,
        targetKind: "drive",
        targetId: registered.externalId,
        state: "member",
        level: permission.role,
        externalRef: permission.id,
        expiresAt: null,
        detail: null,
      });
    }
    targets.push({
      kind: "drive",
      externalId: registered.externalId,
      label: drive.name,
      parentExternalId: null,
      metadata: { sharedAccess: shared },
      manageable: drive.canManageMembers,
    });
  }

  return {
    accounts: [...accounts.values()],
    memberships,
    // A refresh of a few accounts leaves the drive catalogue alone.
    targets: wanted === undefined ? targets : [],
    scannedTargetKinds: ["drive"],
    stats: { drives: targets.length, members: accounts.size },
  };
}
