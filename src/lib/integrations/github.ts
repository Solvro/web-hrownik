import { createAppAuth } from "@octokit/auth-app";
import { RequestError } from "@octokit/request-error";
import type { Octokit } from "@octokit/rest";

import { env } from "@/env";
import { createGithubOctokit } from "@/lib/integrations/github-rate-limit";

interface GithubConfig {
  appId: string;
  privateKey: string;
  org: string;
}

function getGithubConfig(): GithubConfig | null {
  if (
    env.GITHUB_APP_ID === undefined ||
    env.GITHUB_APP_PRIVATE_KEY === undefined ||
    env.GITHUB_ORG === undefined
  ) {
    return null;
  }
  return {
    appId: env.GITHUB_APP_ID,
    privateKey: env.GITHUB_APP_PRIVATE_KEY.replaceAll(
      String.raw`\n`,
      "\n",
    ).replaceAll(String.raw`\r`, ""),
    org: env.GITHUB_ORG,
  };
}

export function isGithubConfigured(): boolean {
  return getGithubConfig() !== null;
}

/** The organization login from configuration, or null when GitHub is not configured. */
export function getGithubOrgName(): string | null {
  return getGithubConfig()?.org ?? null;
}

let cachedOctokit: Promise<Octokit> | null = null;
let cachedAppClient: GithubOrgClient | null = null;

/** The installation changed (reinstalled, suspended, permissions edited): mint a fresh client next time. */
export function invalidateGithubClient(): void {
  cachedOctokit = null;
  cachedAppClient = null;
}

/**
 * Returns an Octokit instance authenticated as the GitHub App's installation
 * on GITHUB_ORG. Resolves the installation id via the app-level JWT instead
 * of requiring a separate env var.
 */
async function getOrgOctokit(config: GithubConfig): Promise<Octokit> {
  cachedOctokit ??= resolveOrgOctokit(config).catch((error: unknown) => {
    // Don't cache a failed resolution (e.g. app not installed on the org
    // yet) — retry on the next call instead of failing forever.
    cachedOctokit = null;
    throw error;
  });
  return cachedOctokit;
}

/**
 * Revoked tokens (401) and a reinstalled app (the old installation id 404s when
 * minting a token) both mean the cached client is dead for good.
 */
function isStaleInstallationError(error: unknown): boolean {
  if (!(error instanceof RequestError)) {
    return false;
  }
  return (
    error.status === 401 ||
    (error.status === 404 && error.request.url.includes("/access_tokens"))
  );
}

async function resolveOrgOctokit(config: GithubConfig): Promise<Octokit> {
  const { data: installation } = await getAppClient(config).octokit.request(
    "GET /orgs/{org}/installation",
    { org: config.org },
  );

  const octokit = createGithubOctokit({
    authStrategy: createAppAuth,
    auth: {
      appId: config.appId,
      privateKey: config.privateKey,
      installationId: installation.id,
    },
  });
  octokit.hook.error("request", (error) => {
    if (isStaleInstallationError(error)) {
      cachedOctokit = null;
    }
    throw error;
  });
  return octokit;
}

export async function inviteMemberToOrg(githubUsername: string): Promise<void> {
  const config = getGithubConfig();
  if (config === null) {
    console.warn(
      `GitHub integration not configured, skipping org invite for ${githubUsername}`,
    );
    return;
  }

  // Looked up here rather than via github-org.ts, which imports this module.
  const octokit = await getOrgOctokit(config);
  let inviteeId: number;
  try {
    const { data } = await octokit.rest.users.getByUsername({
      username: githubUsername,
    });
    inviteeId = data.id;
  } catch (error) {
    if (isNotFound(error)) {
      throw new Error(`GitHub user ${githubUsername} does not exist`, {
        cause: error,
      });
    }
    throw error;
  }
  await octokit.rest.orgs.createInvitation({
    org: config.org,
    invitee_id: inviteeId,
  });
}

export async function addMemberToTeam(
  teamSlug: string,
  githubUsername: string,
): Promise<void> {
  const config = getGithubConfig();
  if (config === null) {
    console.warn(
      `GitHub integration not configured, skipping team add for ${githubUsername}`,
    );
    return;
  }

  const octokit = await getOrgOctokit(config);
  await octokit.rest.teams.addOrUpdateMembershipForUserInOrg({
    org: config.org,
    team_slug: teamSlug,
    username: githubUsername,
  });
}

export async function removeMemberFromTeam(
  teamSlug: string,
  githubUsername: string,
): Promise<void> {
  const config = getGithubConfig();
  if (config === null) {
    console.warn(
      `GitHub integration not configured, skipping team removal for ${githubUsername}`,
    );
    return;
  }

  const octokit = await getOrgOctokit(config);
  await octokit.rest.teams.removeMembershipForUserInOrg({
    org: config.org,
    team_slug: teamSlug,
    username: githubUsername,
  });
}

export interface OrgRepo {
  id: number;
  fullName: string;
}

export interface GithubUserProfile {
  login: string;
  name: string | null;
}

function isNotFound(error: unknown): boolean {
  return error instanceof RequestError && error.status === 404;
}

export async function getGithubUserProfile(
  username: string,
): Promise<GithubUserProfile | null> {
  const octokit = await getGithubOctokit();
  if (octokit === null) {
    return null;
  }

  try {
    const { data: user } = await octokit.rest.users.getByUsername({
      username,
    });
    return { login: user.login, name: user.name };
  } catch (error) {
    if (isNotFound(error)) {
      // 404 means the GitHub user doesn't exist — expected, no need to log
    } else {
      console.warn(`Failed to fetch GitHub profile for ${username}:`, error);
    }
    return null;
  }
}

let repoCache: { repos: OrgRepo[]; timestamp: number } | null = null;
const REPO_CACHE_TTL = 5 * 60 * 1000; // 5 minutes

export async function listOrgRepos(): Promise<OrgRepo[]> {
  if (repoCache !== null && Date.now() - repoCache.timestamp < REPO_CACHE_TTL) {
    return repoCache.repos;
  }

  const config = getGithubConfig();
  if (config === null) {
    return [];
  }

  try {
    const octokit = await getOrgOctokit(config);
    const repos = await octokit.paginate(octokit.rest.repos.listForOrg, {
      org: config.org,
      per_page: 100,
    });

    const mapped = repos.map((repo) => ({
      id: repo.id,
      fullName: repo.full_name,
    }));
    repoCache = { repos: mapped, timestamp: Date.now() };
    return mapped;
  } catch (error) {
    // Callers decide how to degrade: write paths must not guess ids.
    console.warn("Failed to list GitHub org repos:", error);
    throw error;
  }
}

/** Display-only variant: an unreachable GitHub yields an empty list. */
export async function listOrgReposOrEmpty(): Promise<OrgRepo[]> {
  try {
    return await listOrgRepos();
  } catch {
    return [];
  }
}

export function clearOrgReposCache() {
  repoCache = null;
}

/** Shared org-installation Octokit instance for callers outside this module (e.g. activity sync). */
export async function getGithubOctokit(): Promise<Octokit | null> {
  const config = getGithubConfig();
  if (config === null) {
    return null;
  }
  return getOrgOctokit(config);
}

export interface RepoIssueOrPull {
  number: number;
  title: string;
  url: string;
  author: string;
  isPullRequest: boolean;
}

export async function listOpenIssuesAndPulls(
  githubRepoFullName: string,
): Promise<RepoIssueOrPull[]> {
  const octokit = await getGithubOctokit();
  if (octokit === null) {
    return [];
  }

  const [owner, repoName] = githubRepoFullName.split("/");

  try {
    const items = await octokit.paginate(octokit.rest.issues.listForRepo, {
      owner,
      repo: repoName,
      state: "open",
      per_page: 100,
    });
    return items.map((item) => ({
      number: item.number,
      title: item.title,
      url: item.html_url,
      author: item.user?.login ?? "unknown",
      isPullRequest: item.pull_request !== undefined,
    }));
  } catch (error) {
    console.warn(`Failed to list issues for ${githubRepoFullName}:`, error);
    return [];
  }
}

export interface GithubOrgClient {
  octokit: Octokit;
  org: string;
}

/** Installation-authenticated client plus the org login, or null when GitHub is not configured. */
export async function getGithubOrgClient(): Promise<GithubOrgClient | null> {
  const config = getGithubConfig();
  if (config === null) {
    return null;
  }
  return { octokit: await getOrgOctokit(config), org: config.org };
}

function getAppClient(config: GithubConfig): GithubOrgClient {
  cachedAppClient ??= {
    octokit: createGithubOctokit({
      authStrategy: createAppAuth,
      auth: { appId: config.appId, privateKey: config.privateKey },
    }),
    org: config.org,
  };
  return cachedAppClient;
}

/**
 * App-JWT-authenticated client. Some endpoints (e.g. the org installation
 * lookup) reject installation tokens and only accept the app's own identity.
 */
export function getGithubAppClient(): GithubOrgClient | null {
  const config = getGithubConfig();
  return config === null ? null : getAppClient(config);
}
