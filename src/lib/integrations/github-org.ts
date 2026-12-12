import { RequestError } from "@octokit/request-error";
import type { Octokit } from "@octokit/rest";

import type { GithubOrgClient } from "@/lib/integrations/github";
import {
  getGithubAppClient,
  getGithubOrgClient,
} from "@/lib/integrations/github";
import { GithubRateLimitError } from "@/lib/integrations/github-rate-limit";
import { githubLoginSchema } from "@/lib/schemas/github";

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** GitHub's invitation quota resets on a rolling 24 h window; an hour is a polite first retry. */
const INVITATION_LIMIT_RETRY_MS = 60 * 60 * 1000;
const PER_PAGE = 100;
const GRAPHQL_PAGE_SIZE = 100;
const GRAPHQL_TEAMS_PER_QUERY = 10;
const GRAPHQL_USERS_PER_QUERY = 50;

export type RepoPermission = "admin" | "maintain" | "push" | "triage" | "pull";
/** `admin` is deliberately not assignable: HRownik never grants it. */
export type GrantablePermission = Exclude<RepoPermission, "admin">;
export type TeamRole = "member" | "maintainer";

export interface ActionResult {
  /** True when GitHub was already in the requested state. */
  alreadyDone: boolean;
}

/** The team, repo or user an operation targets does not exist (any more). */
export class GithubTargetMissingError extends Error {
  readonly kind: "team" | "repo" | "user";
  readonly target: string;

  constructor(
    kind: "team" | "repo" | "user",
    target: string,
    options?: { cause?: unknown },
  ) {
    super(`GitHub ${kind} ${target} does not exist`, options);
    this.name = "GithubTargetMissingError";
    this.kind = kind;
    this.target = target;
  }
}

async function requireOrgClient(): Promise<GithubOrgClient> {
  const client = await getGithubOrgClient();
  if (client === null) {
    throw new Error("GitHub integration is not configured");
  }
  return client;
}

function isStatus(error: unknown, status: number): error is RequestError {
  return error instanceof RequestError && error.status === status;
}

/** Messages from the response body only, so unrelated error text can't match. */
function responseMessages(error: RequestError): string[] {
  const data: unknown = error.response?.data;
  if (typeof data !== "object" || data === null) {
    return [];
  }
  const messages: string[] = [];
  if ("message" in data && typeof data.message === "string") {
    messages.push(data.message);
  }
  if ("errors" in data && Array.isArray(data.errors)) {
    for (const item of data.errors as unknown[]) {
      if (typeof item === "string") {
        messages.push(item);
      } else if (
        typeof item === "object" &&
        item !== null &&
        "message" in item &&
        typeof item.message === "string"
      ) {
        messages.push(item.message);
      }
    }
  }
  return messages;
}

async function exists(run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run();
    return true;
  } catch (error) {
    if (isStatus(error, 404)) {
      return false;
    }
    throw error;
  }
}

async function teamExists(client: GithubOrgClient, slug: string) {
  return exists(async () =>
    client.octokit.request("GET /orgs/{org}/teams/{team_slug}", {
      org: client.org,
      team_slug: slug,
    }),
  );
}

async function repoExists(octokit: Octokit, owner: string, repo: string) {
  return exists(async () =>
    octokit.request("GET /repos/{owner}/{repo}", { owner, repo }),
  );
}

async function assertTeamExists(
  client: GithubOrgClient,
  slug: string,
  cause: unknown,
): Promise<void> {
  if (!(await teamExists(client, slug))) {
    throw new GithubTargetMissingError("team", slug, { cause });
  }
}

async function assertRepoExists(
  octokit: Octokit,
  owner: string,
  repo: string,
  cause: unknown,
): Promise<void> {
  if (!(await repoExists(octokit, owner, repo))) {
    throw new GithubTargetMissingError("repo", `${owner}/${repo}`, { cause });
  }
}

/** Runs a removal where 404 means "already gone", after `onNotFound` has ruled out a missing parent. */
async function removal(
  run: () => Promise<unknown>,
  onNotFound?: (error: RequestError) => Promise<void>,
): Promise<ActionResult> {
  try {
    await run();
    return { alreadyDone: false };
  } catch (error) {
    if (isStatus(error, 404)) {
      await onNotFound?.(error);
      return { alreadyDone: true };
    }
    throw error;
  }
}

// --- Installation ---------------------------------------------------------

export interface InstallationHealth {
  installationId: number;
  permissions: Partial<Record<string, "read" | "write" | "admin">>;
  repositorySelection: "all" | "selected";
  events: string[];
  suspendedAt: Date | null;
}

export async function getInstallationHealth(): Promise<InstallationHealth> {
  const client = getGithubAppClient();
  if (client === null) {
    throw new Error("GitHub integration is not configured");
  }
  const { data } = await client.octokit.request(
    "GET /orgs/{org}/installation",
    { org: client.org },
  );
  const permissions: InstallationHealth["permissions"] = {};
  for (const [key, value] of Object.entries(data.permissions)) {
    permissions[key] = value;
  }
  return {
    installationId: data.id,
    permissions,
    repositorySelection: data.repository_selection,
    events: data.events,
    suspendedAt:
      data.suspended_at === null ? null : new Date(data.suspended_at),
  };
}

// --- Members --------------------------------------------------------------

export interface OrgMember {
  id: number;
  login: string;
  avatarUrl: string;
  type: string;
  role: "admin" | "member";
}

export async function listOrgMembers(): Promise<OrgMember[]> {
  const { octokit, org } = await requireOrgClient();
  const result = new Map<number, OrgMember>();
  // Admins are scanned first, so if a user ever shows up in both lists the
  // first sighting (admin) wins.
  for (const role of ["admin", "member"] as const) {
    const users = await octokit.paginate("GET /orgs/{org}/members", {
      org,
      role,
      per_page: PER_PAGE,
    });
    for (const user of users) {
      if (!result.has(user.id)) {
        result.set(user.id, {
          id: user.id,
          login: user.login,
          avatarUrl: user.avatar_url,
          type: user.type,
          role,
        });
      }
    }
  }
  return [...result.values()];
}

/**
 * Public profile names for the scanned inventory, in bounded GraphQL batches.
 * Check numeric ids too: a login renamed/reused during the scan must never
 * lend another person's name to an account. Bots and email-only invitations
 * are not GitHub User profiles.
 */
export async function getGithubUserNames(
  accounts: readonly {
    externalId: string;
    handle: string | null;
    isBot: boolean;
  }[],
): Promise<Map<string, string | null>> {
  const users = [
    ...new Map(
      accounts
        .filter(
          (account) =>
            !account.isBot &&
            account.handle !== null &&
            githubLoginSchema.safeParse(account.handle).success &&
            /^\d+$/u.test(account.externalId),
        )
        .map((account) => [account.externalId, account]),
    ).values(),
  ];
  const names = new Map<string, string | null>();
  if (users.length === 0) {
    return names;
  }
  const { octokit } = await requireOrgClient();
  for (
    let offset = 0;
    offset < users.length;
    offset += GRAPHQL_USERS_PER_QUERY
  ) {
    const batch = users.slice(offset, offset + GRAPHQL_USERS_PER_QUERY);
    const definitions = batch
      .map((_, index) => `$l${String(index)}: String!`)
      .join(", ");
    const aliases = batch
      .map(
        (_, index) =>
          `u${String(index)}: user(login: $l${String(index)}) { databaseId name }`,
      )
      .join("\n");
    const variables = Object.fromEntries(
      batch.map((account, index) => [`l${String(index)}`, account.handle]),
    );
    type ProfileNames = Record<
      string,
      { databaseId: number | null; name: string | null } | null
    >;
    let data: ProfileNames;
    try {
      data = await octokit.graphql<ProfileNames>(
        `query(${definitions}) { ${aliases} }`,
        variables,
      );
    } catch (error) {
      // A user can disappear or rename between REST inventory and GraphQL.
      // Octokit throws even when the remaining aliases returned good data.
      // Only a missing top-level profile is harmless; auth/rate/API errors
      // still abort the scan rather than publishing an incomplete snapshot.
      if (
        !(error instanceof Error) ||
        !("errors" in error) ||
        !Array.isArray(error.errors) ||
        error.errors.length === 0 ||
        !error.errors.every(
          (entry: unknown) =>
            typeof entry === "object" &&
            entry !== null &&
            "type" in entry &&
            entry.type === "NOT_FOUND" &&
            "path" in entry &&
            Array.isArray(entry.path) &&
            entry.path.length === 1 &&
            typeof entry.path[0] === "string" &&
            /^u\d+$/u.test(entry.path[0]) &&
            Number(entry.path[0].slice(1)) < batch.length,
        ) ||
        !("data" in error) ||
        typeof error.data !== "object" ||
        error.data === null
      ) {
        throw error;
      }
      data = error.data as ProfileNames;
    }
    for (const [index, account] of batch.entries()) {
      const user = data[`u${String(index)}`];
      if (
        user?.databaseId !== null &&
        user?.databaseId !== undefined &&
        String(user.databaseId) === account.externalId
      ) {
        const name = user.name?.trim() ?? "";
        names.set(account.externalId, name === "" ? null : name);
      }
    }
  }
  return names;
}

export interface OrgMembership {
  state: "active" | "pending";
  role: "admin" | "member";
}

/** Null when the user has neither joined nor been invited. */
export async function getOrgMembershipDetails(
  login: string,
): Promise<OrgMembership | null> {
  const { octokit, org } = await requireOrgClient();
  try {
    const { data } = await octokit.request(
      "GET /orgs/{org}/memberships/{username}",
      { org, username: login },
    );
    return {
      state: data.state === "pending" ? "pending" : "active",
      role: data.role === "admin" ? "admin" : "member",
    };
  } catch (error) {
    if (isStatus(error, 404)) {
      return null;
    }
    throw error;
  }
}

/** Null when the user has neither joined nor been invited. */
export async function getOrgMembership(
  login: string,
): Promise<"active" | "pending" | null> {
  const membership = await getOrgMembershipDetails(login);
  return membership?.state ?? null;
}

/**
 * Removes a member, or cancels a pending invitation. Deliberately the DELETE
 * memberships endpoint; the PUT counterpart could demote owners.
 */
export async function removeOrgMember(login: string): Promise<ActionResult> {
  const { octokit, org } = await requireOrgClient();
  return removal(async () =>
    octokit.request("DELETE /orgs/{org}/memberships/{username}", {
      org,
      username: login,
    }),
  );
}

export interface OutsideCollaborator {
  id: number;
  login: string;
  avatarUrl: string;
}

export async function listOutsideCollaborators(): Promise<
  OutsideCollaborator[]
> {
  const { octokit, org } = await requireOrgClient();
  const users = await octokit.paginate(
    "GET /orgs/{org}/outside_collaborators",
    { org, per_page: PER_PAGE },
  );
  return users.map((user) => ({
    id: user.id,
    login: user.login,
    avatarUrl: user.avatar_url,
  }));
}

// --- Invitations ----------------------------------------------------------

export interface OrgInvitation {
  id: number;
  /** Null for e-mail invitations. The API does not expose the invitee's numeric id. */
  inviteeLogin: string | null;
  email: string | null;
  role: string;
  createdAt: Date;
  expiresAt: Date;
}

export interface FailedOrgInvitation {
  id: number;
  inviteeLogin: string | null;
  email: string | null;
  failedAt: Date | null;
  failedReason: string | null;
}

export async function listOrgInvitations(): Promise<OrgInvitation[]> {
  const { octokit, org } = await requireOrgClient();
  const invitations = await octokit.paginate("GET /orgs/{org}/invitations", {
    org,
    per_page: PER_PAGE,
  });
  return invitations.map((invitation) => {
    const createdAt = new Date(invitation.created_at);
    return {
      id: invitation.id,
      inviteeLogin: invitation.login,
      email: invitation.email,
      role: invitation.role,
      createdAt,
      // GitHub does not return an expiry; invitations live for 7 days.
      expiresAt: new Date(createdAt.getTime() + INVITATION_TTL_MS),
    };
  });
}

export async function listFailedOrgInvitations(): Promise<
  FailedOrgInvitation[]
> {
  const { octokit, org } = await requireOrgClient();
  const invitations = await octokit.paginate(
    "GET /orgs/{org}/failed_invitations",
    { org, per_page: PER_PAGE },
  );
  return invitations.map((invitation) => ({
    id: invitation.id,
    inviteeLogin: invitation.login,
    email: invitation.email,
    failedAt:
      invitation.failed_at === null || invitation.failed_at === undefined
        ? null
        : new Date(invitation.failed_at),
    failedReason: invitation.failed_reason ?? null,
  }));
}

export interface InviteResult extends ActionResult {
  /** Present only when this call created the invitation. */
  invitationId?: number;
  createdAt?: Date;
}

export async function inviteToOrg(inviteeId: number): Promise<InviteResult> {
  const { octokit, org } = await requireOrgClient();
  try {
    const { data } = await octokit.request("POST /orgs/{org}/invitations", {
      org,
      invitee_id: inviteeId,
    });
    return {
      alreadyDone: false,
      invitationId: Number(data.id),
      createdAt: new Date(data.created_at),
    };
  } catch (error) {
    if (error instanceof RequestError) {
      const messages = responseMessages(error);
      if (
        messages.some((message) => /over invitation rate limit/i.test(message))
      ) {
        throw new GithubRateLimitError(INVITATION_LIMIT_RETRY_MS, {
          cause: error,
        });
      }
      if (
        error.status === 422 &&
        messages.some((message) =>
          /already (?:a part of|a member|invited|exists)|pending invitation/i.test(
            message,
          ),
        )
      ) {
        return { alreadyDone: true };
      }
    }
    throw error;
  }
}

export async function cancelOrgInvitation(
  invitationId: number,
): Promise<ActionResult> {
  const { octokit, org } = await requireOrgClient();
  return removal(async () =>
    octokit.request("DELETE /orgs/{org}/invitations/{invitation_id}", {
      org,
      invitation_id: invitationId,
    }),
  );
}

// --- Teams ----------------------------------------------------------------

export interface OrgTeam {
  id: number;
  /** GraphQL global id, needed for `listTeamImmediateMembers`. */
  nodeId: string;
  slug: string;
  name: string;
  privacy: "secret" | "closed";
  parentId: number | null;
}

interface RestTeam {
  id: number;
  node_id: string;
  slug: string;
  name: string;
  privacy?: string;
  parent?: { id: number } | null;
}

function mapTeam(team: RestTeam): OrgTeam {
  return {
    id: team.id,
    nodeId: team.node_id,
    slug: team.slug,
    name: team.name,
    privacy: team.privacy === "secret" ? "secret" : "closed",
    parentId: team.parent?.id ?? null,
  };
}

export async function listOrgTeams(): Promise<OrgTeam[]> {
  const { octokit, org } = await requireOrgClient();
  const teams = await octokit.paginate("GET /orgs/{org}/teams", {
    org,
    per_page: PER_PAGE,
  });
  return teams.map((team) => mapTeam(team));
}

/** Approximates GitHub's name-to-slug rule (best effort for non-ASCII); used to find a team that already exists. */
function slugifyTeamName(name: string): string {
  return name
    .replaceAll("ł", "l")
    .replaceAll("Ł", "L")
    .normalize("NFKD")
    .replaceAll(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "");
}

export async function createOrgTeam(input: {
  name: string;
  parentTeamId?: number;
  privacy: "closed";
}): Promise<OrgTeam & ActionResult> {
  const client = await requireOrgClient();
  try {
    const { data } = await client.octokit.request("POST /orgs/{org}/teams", {
      org: client.org,
      name: input.name,
      privacy: input.privacy,
      parent_team_id: input.parentTeamId,
    });
    return { ...mapTeam(data), alreadyDone: false };
  } catch (error) {
    if (
      isStatus(error, 422) &&
      error.response?.data !== undefined &&
      JSON.stringify(error.response.data).includes("already_exists")
    ) {
      const { data } = await client.octokit.request(
        "GET /orgs/{org}/teams/{team_slug}",
        { org: client.org, team_slug: slugifyTeamName(input.name) },
      );
      return { ...mapTeam(data), alreadyDone: true };
    }
    throw error;
  }
}

export interface TeamMember {
  userId: number;
  login: string;
  role: TeamRole;
}

interface TeamMembersPage {
  edges: {
    role: "MEMBER" | "MAINTAINER";
    node: { databaseId: number | null; login: string };
  }[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
}

const MEMBERS_FIELDS = `members(membership: IMMEDIATE, first: ${String(GRAPHQL_PAGE_SIZE)}, after: $CURSOR) {
  edges { role node { databaseId login } }
  pageInfo { hasNextPage endCursor }
}`;

/**
 * Direct (non-inherited) members per team. REST also returns members of child
 * teams, which would hide real discrepancies, hence GraphQL IMMEDIATE.
 * Teams are looked up by node id, so a deleted or renamed team shows up as
 * `null` instead of masquerading as an empty team. Several teams share one
 * query as aliases; teams with more pages are re-queried with their cursor.
 */
export async function listTeamImmediateMembers(
  teams: { id: number; nodeId: string }[],
): Promise<Map<number, TeamMember[] | null>> {
  const { octokit } = await requireOrgClient();
  const result = new Map<number, TeamMember[] | null>();
  let pending = new Map<number, { nodeId: string; cursor: string | null }>();
  for (const team of teams) {
    result.set(team.id, []);
    pending.set(team.id, { nodeId: team.nodeId, cursor: null });
  }

  while (pending.size > 0) {
    const next = new Map<number, { nodeId: string; cursor: string | null }>();
    const entries = [...pending.entries()];
    for (
      let offset = 0;
      offset < entries.length;
      offset += GRAPHQL_TEAMS_PER_QUERY
    ) {
      const batch = entries.slice(offset, offset + GRAPHQL_TEAMS_PER_QUERY);
      const variableDefs = batch
        .map(
          (_, index) => `$n${String(index)}: ID!, $c${String(index)}: String`,
        )
        .join(", ");
      const aliases = batch
        .map(
          (_, index) =>
            `t${String(index)}: node(id: $n${String(index)}) { ... on Team { ${MEMBERS_FIELDS.replace("$CURSOR", `$c${String(index)}`)} } }`,
        )
        .join("\n");
      const variables: Record<string, string | null> = {};
      for (const [index, [, { nodeId, cursor }]] of batch.entries()) {
        variables[`n${String(index)}`] = nodeId;
        variables[`c${String(index)}`] = cursor;
      }

      const data = await octokit.graphql<
        Record<string, { members?: TeamMembersPage } | null>
      >(`query(${variableDefs}) { ${aliases} }`, variables);

      for (const [index, [teamId]] of batch.entries()) {
        const node = data[`t${String(index)}`];
        if (node?.members === undefined) {
          result.set(teamId, null);
          continue;
        }
        const list = result.get(teamId);
        for (const edge of node.members.edges) {
          if (edge.node.databaseId === null) {
            continue;
          }
          list?.push({
            userId: edge.node.databaseId,
            login: edge.node.login,
            role: edge.role === "MAINTAINER" ? "maintainer" : "member",
          });
        }
        const { hasNextPage, endCursor } = node.members.pageInfo;
        const current = pending.get(teamId);
        if (hasNextPage && endCursor !== null && current !== undefined) {
          next.set(teamId, { nodeId: current.nodeId, cursor: endCursor });
        }
      }
    }
    pending = next;
  }
  return result;
}

/**
 * `pending` means the user is not in the org yet and was sent an org
 * invitation. A 404 with an existing team means the user does not exist.
 */
export async function setTeamMembership(
  teamSlug: string,
  login: string,
  role: TeamRole,
): Promise<{ state: "active" | "pending" }> {
  const client = await requireOrgClient();
  try {
    const { data } = await client.octokit.request(
      "PUT /orgs/{org}/teams/{team_slug}/memberships/{username}",
      { org: client.org, team_slug: teamSlug, username: login, role },
    );
    return { state: data.state === "pending" ? "pending" : "active" };
  } catch (error) {
    if (isStatus(error, 404)) {
      await assertTeamExists(client, teamSlug, error);
      throw new GithubTargetMissingError("user", login, { cause: error });
    }
    throw error;
  }
}

/** Null when the user is not in the team (and has no pending team invitation). */
export async function getTeamMembership(
  teamSlug: string,
  login: string,
  options: { teamKnown?: boolean } = {},
): Promise<{ state: "active" | "pending"; role: TeamRole } | null> {
  const client = await requireOrgClient();
  try {
    const { data } = await client.octokit.request(
      "GET /orgs/{org}/teams/{team_slug}/memberships/{username}",
      { org: client.org, team_slug: teamSlug, username: login },
    );
    return {
      state: data.state === "pending" ? "pending" : "active",
      role: data.role === "maintainer" ? "maintainer" : "member",
    };
  } catch (error) {
    if (isStatus(error, 404)) {
      // Not being in the team is normal; the extra lookup is only for
      // callers that can't be sure the team exists.
      if (options.teamKnown !== true) {
        await assertTeamExists(client, teamSlug, error);
      }
      return null;
    }
    throw error;
  }
}

export async function removeTeamMembership(
  teamSlug: string,
  login: string,
): Promise<ActionResult> {
  const client = await requireOrgClient();
  return removal(
    async () =>
      client.octokit.request(
        "DELETE /orgs/{org}/teams/{team_slug}/memberships/{username}",
        { org: client.org, team_slug: teamSlug, username: login },
      ),
    async (error) => assertTeamExists(client, teamSlug, error),
  );
}

// --- Repositories ---------------------------------------------------------

export interface TeamRepo {
  id: number;
  fullName: string;
  permission: RepoPermission;
}

const PERMISSION_ORDER: RepoPermission[] = [
  "admin",
  "maintain",
  "push",
  "triage",
  "pull",
];

/** `role_name` uses the legacy names read/write for pull/push. */
function normalizeRoleName(roleName: string | undefined): string | undefined {
  if (roleName === "read") {
    return "pull";
  }
  if (roleName === "write") {
    return "push";
  }
  return roleName;
}

function isRepoPermission(value: string | undefined): value is RepoPermission {
  return PERMISSION_ORDER.includes(value as RepoPermission);
}

function highestPermission(
  permissions: Partial<Record<RepoPermission, boolean>> | undefined,
  roleName: string | undefined,
): RepoPermission {
  const fromFlags = PERMISSION_ORDER.find(
    (level) => permissions?.[level] === true,
  );
  if (fromFlags !== undefined) {
    return fromFlags;
  }
  const normalized = normalizeRoleName(roleName);
  return isRepoPermission(normalized) ? normalized : "pull";
}

/**
 * GitHub's docs describe this endpoint only as the team's repositories
 * visible to the app, and say explicitly that inheritance through parent teams
 * is covered by the separate "check team permissions for a repository"
 * endpoint. We therefore treat this list as the team's own assignments and
 * compute the effective permission over the parent chain ourselves. This was
 * not verified against a live org.
 */
export async function listTeamRepos(teamSlug: string): Promise<TeamRepo[]> {
  const { octokit, org } = await requireOrgClient();
  const repos = await octokit.paginate(
    "GET /orgs/{org}/teams/{team_slug}/repos",
    { org, team_slug: teamSlug, per_page: PER_PAGE },
  );
  return repos.map((repo) => ({
    id: repo.id,
    fullName: repo.full_name,
    permission: highestPermission(repo.permissions, repo.role_name),
  }));
}

export async function setTeamRepoPermission(
  teamSlug: string,
  owner: string,
  repo: string,
  permission: GrantablePermission,
): Promise<void> {
  const client = await requireOrgClient();
  try {
    await client.octokit.request(
      "PUT /orgs/{org}/teams/{team_slug}/repos/{owner}/{repo}",
      { org: client.org, team_slug: teamSlug, owner, repo, permission },
    );
  } catch (error) {
    if (isStatus(error, 404)) {
      await assertTeamExists(client, teamSlug, error);
      await assertRepoExists(client.octokit, owner, repo, error);
    }
    throw error;
  }
}

export async function removeTeamRepo(
  teamSlug: string,
  owner: string,
  repo: string,
): Promise<ActionResult> {
  const client = await requireOrgClient();
  return removal(
    async () =>
      client.octokit.request(
        "DELETE /orgs/{org}/teams/{team_slug}/repos/{owner}/{repo}",
        { org: client.org, team_slug: teamSlug, owner, repo },
      ),
    async (error) => {
      await assertTeamExists(client, teamSlug, error);
      await assertRepoExists(client.octokit, owner, repo, error);
    },
  );
}

export interface RepoCollaborator {
  id: number;
  login: string;
  permission: RepoPermission;
}

export async function listRepoDirectCollaborators(
  owner: string,
  repo: string,
): Promise<RepoCollaborator[]> {
  const { octokit } = await requireOrgClient();
  const users = await octokit.paginate(
    "GET /repos/{owner}/{repo}/collaborators",
    { owner, repo, affiliation: "direct", per_page: PER_PAGE },
  );
  return users.map((user) => ({
    id: user.id,
    login: user.login,
    permission: highestPermission(user.permissions, user.role_name),
  }));
}

export async function removeRepoCollaborator(
  owner: string,
  repo: string,
  login: string,
): Promise<ActionResult> {
  const { octokit } = await requireOrgClient();
  return removal(
    async () =>
      octokit.request("DELETE /repos/{owner}/{repo}/collaborators/{username}", {
        owner,
        repo,
        username: login,
      }),
    async (error) => assertRepoExists(octokit, owner, repo, error),
  );
}

export interface GithubRepoById {
  id: number;
  fullName: string;
  archived: boolean;
}

/** Resolves the current full name of a repo tracked by numeric id; null when gone. */
export async function getRepoById(id: number): Promise<GithubRepoById | null> {
  const { octokit } = await requireOrgClient();
  try {
    // Octokit has no typed route for this endpoint, so the response is untyped.
    const response = await octokit.request(
      "GET /repositories/{repository_id}",
      {
        repository_id: id,
      },
    );
    const data = response.data as {
      id: number;
      full_name: string;
      archived: boolean;
    };
    return { id: data.id, fullName: data.full_name, archived: data.archived };
  } catch (error) {
    if (isStatus(error, 404)) {
      return null;
    }
    throw error;
  }
}

// --- Users ----------------------------------------------------------------

export interface GithubUserById {
  id: number;
  login: string;
  avatarUrl: string;
  /** `User`, `Bot`, … — set by lookups that read the full profile. */
  type?: string;
}

/** Null when the account no longer exists. */
export async function getGithubUserById(
  id: number,
): Promise<GithubUserById | null> {
  const { octokit } = await requireOrgClient();
  try {
    const { data } = await octokit.request("GET /user/{account_id}", {
      account_id: id,
    });
    return {
      id: Number(data.id),
      login: data.login,
      avatarUrl: data.avatar_url,
      type: data.type,
    };
  } catch (error) {
    if (isStatus(error, 404)) {
      return null;
    }
    throw error;
  }
}

/** Null when no account has this login. */
export async function getGithubUserByLogin(
  login: string,
): Promise<GithubUserById | null> {
  const { octokit } = await requireOrgClient();
  try {
    const { data } = await octokit.request("GET /users/{username}", {
      username: login,
    });
    return {
      id: Number(data.id),
      login: data.login,
      avatarUrl: data.avatar_url,
    };
  } catch (error) {
    if (isStatus(error, 404)) {
      return null;
    }
    throw error;
  }
}

export interface GithubUserDetails extends GithubUserById {
  type: string;
  name: string | null;
  createdAt: Date;
}

/** For confirming a manually typed login (avatar, name, account age). Null when it does not exist. */
export async function getGithubUserDetails(
  login: string,
): Promise<GithubUserDetails | null> {
  const { octokit } = await requireOrgClient();
  try {
    const { data } = await octokit.request("GET /users/{username}", {
      username: login,
    });
    return {
      id: Number(data.id),
      login: data.login,
      avatarUrl: data.avatar_url,
      type: data.type,
      name: data.name,
      createdAt: new Date(data.created_at),
    };
  } catch (error) {
    if (isStatus(error, 404)) {
      return null;
    }
    throw error;
  }
}
