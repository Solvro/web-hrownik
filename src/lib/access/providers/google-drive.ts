import {
  GoogleDriveError,
  checkDriveAccess,
  getSharedDrive,
  isGoogleDriveConfigured,
} from "@/lib/integrations/google-drive";

import {
  executeGoogleDriveOperation,
  readGoogleDriveLiveState,
} from "./google-drive-execute";
import {
  ensureGoogleIdentities,
  listProposedAddresses,
} from "./google-drive-identity";
import {
  describeReadFailure,
  driveTarget,
  listRegisteredDrives,
  scanGoogleDrive,
} from "./google-drive-scan";
import type {
  AccessProvider,
  DefaultAccessRule,
  ProviderCapabilities,
  ProviderHealth,
  ProviderHealthCheck,
  ScannedTarget,
} from "./types";

const CAPABILITIES: ProviderCapabilities = {
  inviteWithoutAccount: false,
  // Sharing a drive with someone is all it takes; there is nothing to join.
  addRequiresMembership: false,
  scanObservesInvites: true,
  inviteProducesLink: false,
};

async function driveCheck(registered: {
  externalId: string;
  label: string;
}): Promise<ProviderHealthCheck> {
  const check = {
    key: registered.externalId,
    label: `Dysk „${registered.label}”`,
  };
  try {
    const drive = await getSharedDrive(registered.externalId);
    return drive.canManageMembers
      ? { ...check, ok: true }
      : {
          ...check,
          ok: false,
          detail:
            "Konto HRownika nie jest Menedżerem tego dysku, więc nie może zmieniać dostępów.",
        };
  } catch (error) {
    return {
      ...check,
      ok: false,
      detail: describeReadFailure(error, registered.label).message,
    };
  }
}

async function getHealth(): Promise<ProviderHealth> {
  if (!isGoogleDriveConfigured()) {
    return { status: "unconfigured", checks: [], warnings: [] };
  }
  const account = { key: "account", label: "Logowanie konta serwisowego" };
  try {
    await checkDriveAccess();
  } catch (error) {
    const detail =
      error instanceof GoogleDriveError
        ? describeReadFailure(error).message
        : "Nie udało się odczytać klucza prywatnego konta serwisowego.";
    return {
      status: "error",
      checks: [{ ...account, ok: false, detail }],
      warnings: [],
    };
  }
  const drives = await listRegisteredDrives();
  const checks = [
    { ...account, ok: true },
    ...(await Promise.all(drives.map(async (row) => driveCheck(row)))),
  ];
  return {
    status: checks.every(({ ok }) => ok) ? "ok" : "degraded",
    checks,
    warnings: drives.length === 0 ? ["Nie dodano jeszcze żadnego dysku."] : [],
  };
}

async function listTargets(
  kind: Parameters<AccessProvider["listTargets"]>[0],
): Promise<ScannedTarget[]> {
  if (kind !== "drive") {
    return [];
  }
  const drives = await listRegisteredDrives();
  return Promise.all(
    drives.map(async ({ externalId }) => {
      const drive = await getSharedDrive(externalId);
      return {
        kind: "drive" as const,
        externalId,
        label: drive.name,
        parentExternalId: null,
        metadata: {},
        manageable: drive.canManageMembers,
      };
    }),
  );
}

/** The rule from issue #11, offered for every drive. */
async function defaultRules(): Promise<DefaultAccessRule[]> {
  const drives = await listRegisteredDrives();
  return drives.map((drive) => ({
    subjectType: "member_status",
    subjectId: null,
    statuses: ["new", "active", "honorary"],
    target: driveTarget(drive.externalId),
    targetLabel: drive.label,
    level: "writer",
  }));
}

export const googleDriveProvider: AccessProvider = {
  key: "google_drive",
  label: "Dysk Google",
  capabilities: CAPABILITIES,
  isConfigured: isGoogleDriveConfigured,
  // Every registered drive is a target of its own; there is no „platform"
  // to join first.
  getRootTarget: () => null,
  getHealth,
  listTargets,
  scan: scanGoogleDrive,
  execute: executeGoogleDriveOperation,
  readLiveState: readGoogleDriveLiveState,
  defaultRules,
  ensureIdentities: ensureGoogleIdentities,
  listDiscrepancies: listProposedAddresses,
};
