/**
 * An in-memory Google Drive behind `fetch`, so that the real client
 * (authentication, pagination, retries, error reading) runs in tests.
 */
export const SERVICE_ACCOUNT = "hrownik@solvro-test.iam.gserviceaccount.com";

export interface FakePermission {
  id: string;
  type: "user" | "group" | "domain" | "anyone";
  role: string;
  emailAddress?: string;
  domain?: string;
  displayName?: string;
}

interface FakeSharedDrive {
  name: string;
  permissions: FakePermission[];
}

interface Failure {
  /** Matched against „METHOD /drive/v3/…". */
  match: RegExp;
  status: number;
  reason?: string;
  retryAfter?: number;
  times: number;
  /** The request takes effect before it fails. */
  applied?: boolean;
}

export const fakeDrive = {
  drives: new Map<string, FakeSharedDrive>(),
  /** Every change: „create drive email role", „update …", „delete …". */
  calls: [] as string[],
  /** Every API request, „METHOD path?query". */
  requests: [] as string[],
  failures: [] as Failure[],
  /** Forces small pages to exercise pagination. */
  pageSize: 100,
  counter: 0,
};

export function resetFakeDrive(): void {
  fakeDrive.drives = new Map();
  fakeDrive.calls = [];
  fakeDrive.requests = [];
  fakeDrive.failures = [];
  fakeDrive.pageSize = 100;
  fakeDrive.counter = 0;
}

export function shareWith(
  driveId: string,
  email: string,
  role = "writer",
  extra: Partial<FakePermission> = {},
): FakePermission {
  fakeDrive.counter += 1;
  const permission: FakePermission = {
    id: `permission-${fakeDrive.counter}`,
    type: "user",
    role,
    emailAddress: email,
    ...extra,
  };
  driveOf(driveId).permissions.push(permission);
  return permission;
}

export function addDrive(
  id: string,
  name: string,
  serviceRole: string | null = "organizer",
): void {
  fakeDrive.drives.set(id, { name, permissions: [] });
  if (serviceRole !== null) {
    shareWith(id, SERVICE_ACCOUNT, serviceRole);
  }
}

function driveOf(id: string): FakeSharedDrive {
  const drive = fakeDrive.drives.get(id);
  if (drive === undefined) {
    throw new Error(`no fake drive ${id}`);
  }
  return drive;
}

export function roleOf(driveId: string, email: string): string | null {
  return (
    driveOf(driveId).permissions.find(
      ({ emailAddress }) => emailAddress?.toLowerCase() === email,
    )?.role ?? null
  );
}

export function unshare(driveId: string, email: string): void {
  const drive = driveOf(driveId);
  drive.permissions = drive.permissions.filter(
    ({ emailAddress }) => emailAddress?.toLowerCase() !== email,
  );
}

export function failRequest(
  match: RegExp,
  status: number,
  options: Partial<Omit<Failure, "match" | "status">> = {},
): void {
  fakeDrive.failures.push({ match, status, times: 1, ...options });
}

function json(body: unknown, status = 200, headers: HeadersInit = {}) {
  return Response.json(body, { status, headers });
}

function apiError(status: number, reason: string, retryAfter?: number) {
  return json(
    { error: { code: status, message: reason, errors: [{ reason }] } },
    status,
    retryAfter === undefined ? {} : { "retry-after": String(retryAfter) },
  );
}

function canSee(drive: FakeSharedDrive) {
  return drive.permissions.some(
    ({ emailAddress }) => emailAddress === SERVICE_ACCOUNT,
  );
}

function manages(drive: FakeSharedDrive) {
  return drive.permissions.some(
    ({ emailAddress, role }) =>
      emailAddress === SERVICE_ACCOUNT && role === "organizer",
  );
}

function permissionsRoute(
  method: string,
  url: URL,
  driveId: string,
  permissionId: string | undefined,
  body: Record<string, string>,
): Response {
  const drive = fakeDrive.drives.get(driveId);
  if (drive === undefined || !canSee(drive)) {
    return apiError(404, "notFound");
  }
  if (url.searchParams.get("supportsAllDrives") !== "true") {
    return apiError(404, "notFound");
  }
  if (method === "GET") {
    const size = Math.min(
      fakeDrive.pageSize,
      Number(url.searchParams.get("pageSize") ?? 100),
    );
    const start = Number(url.searchParams.get("pageToken") ?? 0);
    const end = start + size;
    return json({
      permissions: drive.permissions.slice(start, end),
      ...(end < drive.permissions.length && { nextPageToken: String(end) }),
    });
  }
  if (!manages(drive)) {
    return apiError(403, "insufficientFilePermissions");
  }
  if (method === "POST") {
    const created = shareWith(driveId, body.emailAddress, body.role);
    fakeDrive.calls.push(
      `create ${driveId} ${body.emailAddress} ${body.role} notify=${url.searchParams.get("sendNotificationEmail")}`,
    );
    return json(created);
  }
  const permission = drive.permissions.find(({ id }) => id === permissionId);
  if (permission === undefined) {
    return apiError(404, "notFound");
  }
  if (method === "PATCH") {
    permission.role = body.role;
    fakeDrive.calls.push(
      `update ${driveId} ${permission.emailAddress} ${body.role}`,
    );
    return json(permission);
  }
  drive.permissions = drive.permissions.filter((row) => row !== permission);
  fakeDrive.calls.push(`delete ${driveId} ${permission.emailAddress}`);
  return new Response(null, { status: 204 });
}

function route(method: string, url: URL, init?: RequestInit): Response {
  const body = (
    typeof init?.body === "string" ? JSON.parse(init.body) : {}
  ) as Record<string, string>;
  // /drive/v3/<collection>/<id>/<child>/<permissionId>
  const [collection, id, child, permissionId] = url.pathname
    .split("/")
    .slice(3);
  if (collection === "files" && child === "permissions") {
    return permissionsRoute(method, url, id, permissionId, body);
  }
  if (url.pathname.endsWith("/drives")) {
    return json({ drives: [] });
  }
  const drive = fakeDrive.drives.get(id);
  if (collection !== "drives" || drive === undefined || !canSee(drive)) {
    return apiError(404, "notFound");
  }
  return json({
    id,
    name: drive.name,
    capabilities: { canManageMembers: manages(drive) },
  });
}

/** `status: 0` stands for a response that never arrives. */
function answer(input: string | URL | Request, init?: RequestInit): Response {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.pathname.endsWith("/token")) {
    return json({
      access_token: "token",
      expires_in: 3600,
      token_type: "Bearer",
    });
  }
  if (url.hostname !== "www.googleapis.com") {
    throw new Error(`unexpected request to ${url.hostname}`);
  }
  const method = (init?.method ?? "GET").toUpperCase();
  const request = `${method} ${url.pathname}${url.search}`;
  fakeDrive.requests.push(request);
  const failure = fakeDrive.failures.find(
    ({ match, times }) => times > 0 && match.test(request),
  );
  if (failure === undefined) {
    return route(method, url, init);
  }
  failure.times -= 1;
  if (failure.applied === true) {
    route(method, url, init);
  }
  if (failure.status === 0) {
    throw new TypeError("fetch failed");
  }
  return apiError(
    failure.status,
    failure.reason ?? "backendError",
    failure.retryAfter,
  );
}

export async function fakeDriveFetch(
  input: string | URL | Request,
  init?: RequestInit,
): Promise<Response> {
  await Promise.resolve();
  return answer(input, init);
}
