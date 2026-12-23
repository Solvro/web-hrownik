import { drive as createDrive } from "@googleapis/drive";
import type { drive_v3 } from "@googleapis/drive";
import { JWT } from "google-auth-library";

import { env } from "@/env";

const SCOPE = "https://www.googleapis.com/auth/drive";
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_ATTEMPTS = 3;
const MAX_INLINE_WAIT_MS = 10_000;
const PAGE_SIZE = 100;
// 1000 pages of 100 permissions: a safety stop for a misbehaving cursor.
const MAX_PAGES = 1000;
const RATE_LIMIT_REASONS = new Set([
  "rateLimitExceeded",
  "userRateLimitExceeded",
  "sharingRateLimitExceeded",
]);
const PERMISSION_FIELDS =
  "id,type,role,emailAddress,domain,displayName,photoLink";

interface GoogleDriveConfig {
  email: string;
  privateKey: string;
}

function getConfig(): GoogleDriveConfig | null {
  const email = env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const privateKey = env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY;
  if (email === undefined || privateKey === undefined) {
    return null;
  }
  return {
    email: email.toLowerCase(),
    // Env files keep the PEM on one line with literal "\n".
    privateKey: privateKey.replaceAll(String.raw`\n`, "\n"),
  };
}

export function isGoogleDriveConfigured(): boolean {
  return getConfig() !== null;
}

/** The address a shared drive has to invite as its manager. */
export function getServiceAccountEmail(): string | null {
  return getConfig()?.email ?? null;
}

export interface SharedDrive {
  id: string;
  name: string;
  /** Whether the service account may change the drive's members. */
  canManageMembers: boolean;
}

export interface DrivePermission {
  id: string;
  /** `user`, `group`, `domain` or `anyone`. */
  type: string;
  role: string;
  emailAddress: string | null;
  domain: string | null;
  displayName: string | null;
  photoLink: string | null;
}

export class GoogleDriveError extends Error {
  /** HTTP status, or null when no response arrived. */
  readonly status: number | null;
  /** Google's error reason, e.g. `userRateLimitExceeded`. */
  readonly reason: string | null;
  readonly retryAfterMs: number | null;

  constructor(
    status: number | null,
    reason: string | null,
    detail: string,
    retryAfterMs: number | null = null,
  ) {
    super(
      `Google Drive request failed: ${status ?? "no response"}${reason === null ? "" : ` (${reason})`} ${detail}`.trim(),
    );
    this.name = "GoogleDriveError";
    this.status = status;
    this.reason = reason;
    this.retryAfterMs = retryAfterMs;
  }

  /** The service account itself could not sign in. */
  get isAuthFailure(): boolean {
    return this.status === 401 || this.reason === "invalid_grant";
  }

  get isRateLimit(): boolean {
    return (
      this.status === 429 ||
      (this.status === 403 &&
        this.reason !== null &&
        RATE_LIMIT_REASONS.has(this.reason))
    );
  }

  /** Google may have carried the request out before failing. */
  get isUncertain(): boolean {
    return this.status === null || (this.status >= 500 && this.status < 600);
  }

  /** Worth trying again later. */
  get retryable(): boolean {
    return (
      this.status === null ||
      this.isRateLimit ||
      (this.status >= 500 && this.status < 600)
    );
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** `error.errors[0].reason` of an API answer, or `error` of a token answer. */
function reasonOf(data: unknown): string | null {
  if (!isRecord(data)) {
    return null;
  }
  const { error } = data;
  if (typeof error === "string") {
    return error;
  }
  if (!isRecord(error) || !Array.isArray(error.errors)) {
    return null;
  }
  const first: unknown = error.errors[0];
  return isRecord(first) && typeof first.reason === "string"
    ? first.reason
    : null;
}

function retryAfterMsOf(headers: unknown): number | null {
  if (!(headers instanceof Headers)) {
    return null;
  }
  const seconds = Number(headers.get("retry-after"));
  return Number.isFinite(seconds) && seconds > 0
    ? Math.ceil(seconds * 1000)
    : null;
}

function toDriveError(error: unknown): GoogleDriveError | null {
  if (!(error instanceof Error)) {
    return null;
  }
  const { response, config } = error as Error & {
    response?: { status: number; data?: unknown; headers?: unknown };
    config?: unknown;
  };
  if (response !== undefined) {
    return new GoogleDriveError(
      response.status,
      reasonOf(response.data),
      error.message,
      retryAfterMsOf(response.headers),
    );
  }
  // A request that was sent but never answered; anything else (e.g. an
  // unreadable private key) is reported as it is.
  return config === undefined
    ? null
    : new GoogleDriveError(null, null, error.message);
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Runs one call, waiting out short rate limits and Google-side failures.
 * With `repeatable: false` only rate limits are retried: Google refused those,
 * while after any other failure the change may already have happened.
 */
async function call<T>(
  run: () => Promise<{ data: T }>,
  { repeatable = true }: { repeatable?: boolean } = {},
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      const { data } = await run();
      return data;
    } catch (error) {
      const failure = toDriveError(error);
      if (failure === null) {
        throw error;
      }
      const waitMs = failure.retryAfterMs ?? 1000 * 2 ** (attempt - 1);
      if (
        failure.status === null ||
        !failure.retryable ||
        (!repeatable && !failure.isRateLimit) ||
        attempt >= MAX_ATTEMPTS ||
        waitMs > MAX_INLINE_WAIT_MS
      ) {
        throw failure;
      }
      await sleep(waitMs);
    }
  }
}

let client: { key: string; drive: drive_v3.Drive } | null = null;

/** The built-in `fetch`, looked up per request. */
async function nativeFetch(
  input: string | URL | Request,
  init?: RequestInit,
): Promise<Response> {
  return fetch(input, init);
}

function getDrive(): drive_v3.Drive {
  const config = getConfig();
  if (config === null) {
    throw new Error("Google Drive integration is not configured");
  }
  const key = `${config.email}\n${config.privateKey}`;
  if (client?.key !== key) {
    const auth = new JWT({
      email: config.email,
      key: config.privateKey,
      scopes: [SCOPE],
      transporterOptions: { fetchImplementation: nativeFetch },
    });
    client = { key, drive: createDrive({ version: "v3", auth }) };
  }
  return client.drive;
}

// Retries are ours (`call`), so that the library doesn't repeat them.
const REQUEST_OPTIONS = {
  retry: false,
  timeout: REQUEST_TIMEOUT_MS,
  fetchImplementation: nativeFetch,
};

/** Throws a 404 when the drive doesn't exist or the account isn't on it. */
export async function getSharedDrive(driveId: string): Promise<SharedDrive> {
  const data = await call(async () =>
    getDrive().drives.get(
      { driveId, fields: "id,name,capabilities(canManageMembers)" },
      REQUEST_OPTIONS,
    ),
  );
  return {
    id: data.id ?? driveId,
    name: data.name ?? driveId,
    canManageMembers: data.capabilities?.canManageMembers === true,
  };
}

/** One small request proving the credentials work and the API is enabled. */
export async function checkDriveAccess(): Promise<void> {
  await call(async () =>
    getDrive().drives.list({ pageSize: 1 }, REQUEST_OPTIONS),
  );
}

function toPermission(permission: drive_v3.Schema$Permission): DrivePermission {
  return {
    id: permission.id ?? "",
    type: permission.type ?? "user",
    role: permission.role ?? "reader",
    emailAddress: permission.emailAddress ?? null,
    domain: permission.domain ?? null,
    displayName: permission.displayName ?? null,
    photoLink: permission.photoLink ?? null,
  };
}

/** Every member of the shared drive, across all pages. */
export async function listPermissions(
  driveId: string,
): Promise<DrivePermission[]> {
  const permissions: DrivePermission[] = [];
  let pageToken: string | undefined;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const data = await call(async () =>
      getDrive().permissions.list(
        {
          fileId: driveId,
          supportsAllDrives: true,
          pageSize: PAGE_SIZE,
          pageToken,
          fields: `nextPageToken,permissions(${PERMISSION_FIELDS})`,
        },
        REQUEST_OPTIONS,
      ),
    );
    permissions.push(
      ...(data.permissions ?? []).map((row) => toPermission(row)),
    );
    pageToken = data.nextPageToken ?? undefined;
    if (pageToken === undefined) {
      return permissions;
    }
  }
  throw new Error("Google Drive permission list exceeded the page limit");
}

/** Google e-mails the person about the access. */
export async function createPermission(
  driveId: string,
  input: { email: string; role: string },
): Promise<DrivePermission> {
  const data = await call(
    async () =>
      getDrive().permissions.create(
        {
          fileId: driveId,
          supportsAllDrives: true,
          sendNotificationEmail: true,
          fields: PERMISSION_FIELDS,
          requestBody: {
            type: "user",
            role: input.role,
            emailAddress: input.email,
          },
        },
        REQUEST_OPTIONS,
      ),
    { repeatable: false },
  );
  return toPermission(data);
}

export async function updatePermission(
  driveId: string,
  permissionId: string,
  role: string,
): Promise<void> {
  await call(async () =>
    getDrive().permissions.update(
      {
        fileId: driveId,
        permissionId,
        supportsAllDrives: true,
        requestBody: { role },
      },
      REQUEST_OPTIONS,
    ),
  );
}

export async function deletePermission(
  driveId: string,
  permissionId: string,
): Promise<void> {
  await call(async () =>
    getDrive().permissions.delete(
      { fileId: driveId, permissionId, supportsAllDrives: true },
      REQUEST_OPTIONS,
    ),
  );
}
