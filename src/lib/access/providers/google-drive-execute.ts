import { normalizeGoogleEmail } from "@/lib/google-drive/emails";
import type { DrivePermission } from "@/lib/integrations/google-drive";
import {
  GoogleDriveError,
  createPermission,
  deletePermission,
  getServiceAccountEmail,
  listPermissions,
  updatePermission,
} from "@/lib/integrations/google-drive";

import { ACCESS_LEVELS } from "../catalog";
import { listRegisteredDrives } from "./google-drive-scan";
import type { ExecutableOperation, OperationResult } from "./types";

type Failure = Extract<OperationResult, { status: "failed" }>;

const MANAGER_MESSAGE =
  "To menedżer dysku. HRownik go nie usuwa ani nie obniża mu poziomu. Zrób to na Dysku Google.";

function fail(error: string, retryable = false): Failure {
  return { status: "failed", error, retryable };
}

function rank(level: string): number {
  return ACCESS_LEVELS.drive?.indexOf(level) ?? -1;
}

async function findPermission(
  driveId: string,
  email: string,
): Promise<DrivePermission | null> {
  const permissions = await listPermissions(driveId);
  return (
    permissions.find(
      (permission) =>
        permission.type === "user" &&
        permission.emailAddress !== null &&
        normalizeGoogleEmail(permission.emailAddress) === email,
    ) ?? null
  );
}

function holds(permissionId: string, level: string): OperationResult {
  return {
    status: "succeeded",
    membership: { state: "member", level, externalRef: permissionId },
  };
}

async function grant(
  driveId: string,
  email: string,
  level: string,
): Promise<OperationResult> {
  const current = await findPermission(driveId, email);
  if (current === null) {
    const created = await createPermission(driveId, { email, role: level });
    return holds(created.id, created.role);
  }
  // Adding never takes anything away from someone already on the drive.
  if (rank(current.role) >= rank(level)) {
    return holds(current.id, current.role);
  }
  await updatePermission(driveId, current.id, level);
  return holds(current.id, level);
}

async function revoke(
  driveId: string,
  email: string,
): Promise<OperationResult> {
  const current = await findPermission(driveId, email);
  if (current === null) {
    return { status: "succeeded", detail: "Tej osoby nie było już na dysku." };
  }
  if (current.role === "organizer") {
    return fail(MANAGER_MESSAGE);
  }
  try {
    await deletePermission(driveId, current.id);
  } catch (error) {
    if (!(error instanceof GoogleDriveError && error.status === 404)) {
      throw error;
    }
  }
  return { status: "succeeded" };
}

async function changeLevel(
  operation: ExecutableOperation,
  email: string,
  level: string,
): Promise<OperationResult> {
  const driveId = operation.target.id;
  const current = await findPermission(driveId, email);
  if (current === null) {
    return {
      ...fail("Tej osoby nie ma już na dysku."),
      memberships: [{ target: operation.target, update: null }],
    };
  }
  if (current.role === level) {
    return holds(current.id, level);
  }
  if (current.role === "organizer") {
    return fail(MANAGER_MESSAGE);
  }
  await updatePermission(driveId, current.id, level);
  return holds(current.id, level);
}

async function run(operation: ExecutableOperation): Promise<OperationResult> {
  const { kind, level, target } = operation;
  if (kind !== "add" && kind !== "remove" && kind !== "set_level") {
    return fail("Ta operacja nie jest obsługiwana na Dysku Google.");
  }
  if (operation.account === null) {
    return fail("Ta osoba nie ma dodanego adresu Google.");
  }
  const email = operation.account.externalId;
  if (email === getServiceAccountEmail()) {
    return fail("HRownik nie zmienia dostępu własnego konta.");
  }
  const drives = await listRegisteredDrives();
  if (!drives.some(({ externalId }) => externalId === target.id)) {
    return fail("Tego dysku nie ma już w HRowniku.");
  }
  if (kind === "remove") {
    return revoke(target.id, email);
  }
  if (level === null) {
    return fail("Nie wybrano poziomu dostępu.");
  }
  return kind === "add"
    ? grant(target.id, email, level)
    : changeLevel(operation, email, level);
}

/** Unknown errors are rethrown rather than guessed at. */
function failureOf(error: unknown): Failure {
  if (!(error instanceof GoogleDriveError)) {
    throw error;
  }
  if (error.isRateLimit) {
    return {
      ...fail(
        "Google chwilowo ogranicza liczbę zapytań. Ponowimy to automatycznie.",
        true,
      ),
      ...(error.retryAfterMs !== null && { retryAfterMs: error.retryAfterMs }),
    };
  }
  if (error.retryable) {
    return fail(
      "Dysk Google jest chwilowo niedostępny. Spróbujemy ponownie.",
      true,
    );
  }
  if (error.isAuthFailure) {
    return fail("Google odrzucił konto serwisowe HRownika.");
  }
  if (error.reason === "invalidSharingRequest") {
    return fail(
      "Google nie pozwolił udostępnić dysku na ten adres. Sprawdź, czy to działające konto Google i czy dysk pozwala na osoby spoza organizacji.",
    );
  }
  if (error.status === 403 || error.status === 404) {
    return fail(
      "HRownik nie może tego zrobić. Sprawdź, czy jego konto jest nadal Menedżerem tego dysku.",
    );
  }
  return fail("Dysk Google odrzucił operację.");
}

export async function executeGoogleDriveOperation(
  operation: ExecutableOperation,
): Promise<OperationResult> {
  try {
    return await run(operation);
  } catch (error) {
    return failureOf(error);
  }
}

/** Whether the drive already matches what the operation asks for. */
export async function readGoogleDriveLiveState(
  operation: ExecutableOperation,
): Promise<"applied" | "not_applied" | "unknown"> {
  if (operation.account === null) {
    return "unknown";
  }
  try {
    const current = await findPermission(
      operation.target.id,
      operation.account.externalId,
    );
    const applied =
      operation.kind === "remove"
        ? current === null
        : current?.role === operation.level;
    return applied ? "applied" : "not_applied";
  } catch {
    // The operation itself will hit the same error and report it properly.
    return "unknown";
  }
}
