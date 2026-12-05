import {
  getGithubAppClient,
  getGithubOrgClient,
} from "@/lib/integrations/github";
import type { GithubOrgClient } from "@/lib/integrations/github";

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PER_PAGE = 100;
const GRAPHQL_PAGE_SIZE = 100;
const GRAPHQL_TEAMS_PER_QUERY = 10;

export type RepoPermission = "admin" | "maintain" | "push" | "triage" | "pull";
/** `admin` is deliberately not assignable: HRownik never grants it. */
export type GrantablePermission = Exclude<RepoPermission, "admin">;
export type TeamRole = "member" | "maintainer";

export interface ActionResult {
  /** True when GitHub was already in the requested state. */
  alreadyDone: boolean;
}

async function requireOrgClient(): Promise<GithubOrgClient> {
  const client = await getGithubOrgClient();
  if (client === null) {
    throw new Error("GitHub integration is not configured");
  }
  return client;
}

function errorStatus(error: unknown): number | null {
  return typeof error === "object" &&
    error !== null &&
    "status" in error &&
    typeof error.status === "number"
    ? error.status
    : null;
}

function errorText(error: unknown): string {
  if (typeof error !== "object" || error === null) {
    return String(error);
  }
  const parts: string[] = [];
  if ("message" in error && typeof error.message === "string") {
    parts.push(error.message);
  }
  if ("response" in error) {
    parts.push(JSON.stringify(error.response));
  }
  return parts.join(" ");
}

async function ignoreNotFound(
  run: () => Promise<unknown>,
): Promise<ActionResult> {
  try {
    await run();
    return { alreadyDone: false };
  } catch (error) {
    if (errorStatus(error) === 404) {
      return { alreadyDone: true };
    }
    throw error;
  }
}

// --- Installation ---------------------------------------------------------

export interface InstallationHealth {
  installationId: number;
  permissions: Record<string, string>;
  repositorySelection: "all" | "selected";
  events: string[];
}

export async function getInstallationHealth(): Promise<InstallationHealth> {
  const client = getGithubAppClient();
  if (client === null) {
    throw new Error("GitHub integration is not configured");
  }
  const { data } = await client.octokit.request(
    "GET /orgs/{org}/installation",
    {
      org: client.org,
    },
  );
  const permissions: Record<string, string> = {};
  for (const [key, value] of Object.entries(data.permissions)) {
    if (typeof value === "string") {
      permissions[key] = value;
    }
  }
  return {
    installationId: data.id,
    permissions,
    repositorySelection: data.repository_selection,
    events: data.events,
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
  // Admins first so a user returned by both lists keeps the higher role.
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

export async function removeOrgMember(login: string): Promise<ActionResult> {
  const { octokit, org } = await requireOrgClient();
  return ignoreNotFound(async () =>
    octokit.request("DELETE /orgs/{org}/members/{username}", {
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
    {
      org,
      per_page: PER_PAGE,
    },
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

export async function inviteToOrg(inviteeId: number): Promise<ActionResult> {
  const { octokit, org } = await requireOrgClient();
  try {
    await octokit.request("POST /orgs/{org}/invitations", {
      org,
      invitee_id: inviteeId,
    });
    return { alreadyDone: false };
  } catch (error) {
    if (
      errorStatus(error) === 422 &&
      /already (?:a part of|a member|invited|exists)|pending invitation/i.test(
        errorText(error),
      )
    ) {
      return { alreadyDone: true };
    }
    throw error;
  }
}

export async function cancelOrgInvitation(
  invitationId: number,
): Promise<ActionResult> {
  const { octokit, org } = await requireOrgClient();
  return ignoreNotFound(async () =>
    octokit.request("DELETE /orgs/{org}/invitations/{invitation_id}", {
      org,
      invitation_id: invitationId,
    }),
  );
}

// --- Teams ----------------------------------------------------------------

export interface OrgTeam {
  id: number;
  slug: string;
  name: string;
  privacy: string;
  parentId: number | null;
}

export async function listOrgTeams(): Promise<OrgTeam[]> {
  const { octokit, org } = await requireOrgClient();
  const teams = await octokit.paginate("GET /orgs/{org}/teams", {
    org,
    per_page: PER_PAGE,
  });
  return teams.map((team) => ({
    id: team.id,
    slug: team.slug,
    name: team.name,
    privacy: team.privacy ?? "closed",
    parentId: team.parent?.id ?? null,
  }));
}

export async function createOrgTeam(input: {
  name: string;
  parentTeamId?: number;
  privacy: "closed";
}): Promise<OrgTeam> {
  const { octokit, org } = await requireOrgClient();
  const { data: team } = await octokit.request("POST /orgs/{org}/teams", {
    org,
    name: input.name,
    privacy: input.privacy,
    parent_team_id: input.parentTeamId,
  });
  return {
    id: team.id,
    slug: team.slug,
    name: team.name,
    privacy: team.privacy ?? input.privacy,
    parentId: team.parent?.id ?? null,
  };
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

const TEAM_FIELDS = `members(membership: IMMEDIATE, first: ${String(GRAPHQL_PAGE_SIZE)}, after: $CURSOR) {
  edges { role node { databaseId login } }
  pageInfo { hasNextPage endCursor }
}`;

/**
 * Direct (non-inherited) members per team. REST also returns members of child
 * teams, which would hide real discrepancies, hence GraphQL IMMEDIATE.
 * Teams are batched as aliases in one query; unknown slugs yield an empty list.
 */
export async function listTeamImmediateMembers(
  teamSlugs: string[],
): Promise<Map<string, TeamMember[]>> {
  const { octokit, org } = await requireOrgClient();
  const result = new Map<string, TeamMember[]>();
  let pending = new Map<string, string | null>();
  for (const slug of teamSlugs) {
    result.set(slug, []);
    pending.set(slug, null);
  }

  while (pending.size > 0) {
    const next = new Map<string, string | null>();
    const entries = [...pending.entries()];
    for (
      let offset = 0;
      offset < entries.length;
      offset += GRAPHQL_TEAMS_PER_QUERY
    ) {
      const batch = entries.slice(offset, offset + GRAPHQL_TEAMS_PER_QUERY);
      const variableDefs = batch
        .map(
          (_, index) =>
            `$s${String(index)}: String!, $c${String(index)}: String`,
        )
        .join(", ");
      const aliases = batch
        .map(
          (_, index) =>
            `t${String(index)}: team(slug: $s${String(index)}) { ${TEAM_FIELDS.replace("$CURSOR", `$c${String(index)}`)} }`,
        )
        .join("\n");
      const variables: Record<string, string | null> = { org };
      for (const [index, [slug, cursor]] of batch.entries()) {
        variables[`s${String(index)}`] = slug;
        variables[`c${String(index)}`] = cursor;
      }

      const data = await octokit.graphql<{
        organization: Record<string, { members: TeamMembersPage } | null>;
      }>(
        `query($org: String!, ${variableDefs}) { organization(login: $org) { ${aliases} } }`,
        variables,
      );

      for (const [index, [slug]] of batch.entries()) {
        const members = data.organization[`t${String(index)}`]?.members;
        if (members === undefined) {
          continue;
        }
        const list = result.get(slug);
        for (const edge of members.edges) {
          if (edge.node.databaseId === null) {
            continue;
          }
          list?.push({
            userId: edge.node.databaseId,
            login: edge.node.login,
            role: edge.role === "MAINTAINER" ? "maintainer" : "member",
          });
        }
        if (
          members.pageInfo.hasNextPage &&
          members.pageInfo.endCursor !== null
        ) {
          next.set(slug, members.pageInfo.endCursor);
        }
      }
    }
    pending = next;
  }
  return result;
}

export async function setTeamMembership(
  teamSlug: string,
  login: string,
  role: TeamRole,
): Promise<{ state: "active" | "pending" }> {
  const { octokit, org } = await requireOrgClient();
  const { data } = await octokit.request(
    "PUT /orgs/{org}/teams/{team_slug}/memberships/{username}",
    { org, team_slug: teamSlug, username: login, role },
  );
  return { state: data.state === "pending" ? "pending" : "active" };
}

export async function removeTeamMembership(
  teamSlug: string,
  login: string,
): Promise<ActionResult> {
  const { octokit, org } = await requireOrgClient();
  return ignoreNotFound(async () =>
    octokit.request(
      "DELETE /orgs/{org}/teams/{team_slug}/memberships/{username}",
      { org, team_slug: teamSlug, username: login },
    ),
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
  return isRepoPermission(roleName) ? roleName : "pull";
}

export async function listTeamRepos(teamSlug: string): Promise<TeamRepo[]> {
  const { octokit, org } = await requireOrgClient();
  const repos = await octokit.paginate(
    "GET /orgs/{org}/teams/{team_slug}/repos",
    {
      org,
      team_slug: teamSlug,
      per_page: PER_PAGE,
    },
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
  const { octokit, org } = await requireOrgClient();
  await octokit.request(
    "PUT /orgs/{org}/teams/{team_slug}/repos/{owner}/{repo}",
    { org, team_slug: teamSlug, owner, repo, permission },
  );
}

export async function removeTeamRepo(
  teamSlug: string,
  owner: string,
  repo: string,
): Promise<ActionResult> {
  const { octokit, org } = await requireOrgClient();
  return ignoreNotFound(async () =>
    octokit.request(
      "DELETE /orgs/{org}/teams/{team_slug}/repos/{owner}/{repo}",
      {
        org,
        team_slug: teamSlug,
        owner,
        repo,
      },
    ),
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
    {
      owner,
      repo,
      affiliation: "direct",
      per_page: PER_PAGE,
    },
  );
  return users.map((user) => ({
    id: user.id,
    login: user.login,
    permission: highestPermission(user.permissions, user.role_name),
  }));
}

// --- Users ----------------------------------------------------------------

export interface GithubUserById {
  id: number;
  login: string;
  avatarUrl: string;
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
    };
  } catch (error) {
    if (errorStatus(error) === 404) {
      return null;
    }
    throw error;
  }
}
