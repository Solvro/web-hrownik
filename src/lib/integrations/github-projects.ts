import { OperationError } from "@/lib/operation-error";
import { orgProjectsMessages } from "@/lib/projects/messages";

import { getGithubOrgClient, isGithubConfigured } from "./github";
import { getInstallationHealth } from "./github-org";

/** An organization's GitHub Project (Projects v2), as stored on a project. */
export interface GithubProjectLink {
  nodeId: string;
  number: number;
  title: string;
  url: string;
}

export type OrgProjectsResult =
  | { status: "ok"; projects: GithubProjectLink[] }
  | { status: "not_configured" | "forbidden" | "error" };

interface ProjectsPage {
  organization: {
    projectsV2: {
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
      nodes: ({
        id: string;
        number: number;
        title: string;
        url: string;
        closed: boolean;
      } | null)[];
    };
  };
}

const PROJECTS_QUERY = `query($org: String!, $cursor: String) {
  organization(login: $org) {
    projectsV2(first: 100, after: $cursor) {
      pageInfo { hasNextPage endCursor }
      nodes { id number title url closed }
    }
  }
}`;

let cache: { projects: GithubProjectLink[]; timestamp: number } | null = null;
const CACHE_TTL = 5 * 60 * 1000;

export function clearOrgProjectsCache(): void {
  cache = null;
}

/** Octokit's GraphQL errors list what GitHub refused. */
function isForbidden(error: unknown): boolean {
  const { errors } = error as { errors?: { type?: string }[] };
  return (
    errors?.some(
      (entry) =>
        entry.type === "FORBIDDEN" || entry.type === "INSUFFICIENT_SCOPES",
    ) ?? false
  );
}

async function fetchOrgProjects(): Promise<OrgProjectsResult> {
  const client = await getGithubOrgClient();
  if (client === null) {
    return { status: "not_configured" };
  }
  // Without the permission GraphQL may answer with an empty list, so ask.
  const { permissions } = await getInstallationHealth();
  if (permissions.organization_projects === undefined) {
    return { status: "forbidden" };
  }
  const projects: GithubProjectLink[] = [];
  let cursor: string | null = null;
  do {
    const data: ProjectsPage = await client.octokit.graphql<ProjectsPage>(
      PROJECTS_QUERY,
      { org: client.org, cursor },
    );
    const { nodes, pageInfo } = data.organization.projectsV2;
    for (const node of nodes) {
      if (node !== null && !node.closed) {
        const { id, number, title, url } = node;
        projects.push({ nodeId: id, number, title, url });
      }
    }
    cursor = pageInfo.hasNextPage ? pageInfo.endCursor : null;
  } while (cursor !== null);
  return {
    status: "ok",
    projects: projects.toSorted((a, b) => a.title.localeCompare(b.title, "pl")),
  };
}

/** The organization's open GitHub Projects; never throws. */
export async function listOrgProjects(): Promise<OrgProjectsResult> {
  if (!isGithubConfigured()) {
    return { status: "not_configured" };
  }
  if (cache !== null && Date.now() - cache.timestamp < CACHE_TTL) {
    return { status: "ok", projects: cache.projects };
  }
  try {
    const result = await fetchOrgProjects();
    if (result.status === "ok") {
      cache = { projects: result.projects, timestamp: Date.now() };
    }
    return result;
  } catch (error) {
    if (isForbidden(error)) {
      return { status: "forbidden" };
    }
    console.warn("Failed to list GitHub org projects:", error);
    return { status: "error" };
  }
}

/** For saving: the chosen project as GitHub describes it, never as sent. */
export async function requireOrgProject(
  nodeId: string,
): Promise<GithubProjectLink> {
  const result = await listOrgProjects();
  if (result.status !== "ok") {
    throw new OperationError(
      "invalid",
      orgProjectsMessages[result.status],
      "githubProjectId",
    );
  }
  const found = result.projects.find((entry) => entry.nodeId === nodeId);
  if (found === undefined) {
    throw new OperationError(
      "invalid",
      "Nie znaleziono tej tablicy wśród otwartych tablic organizacji.",
      "githubProjectId",
    );
  }
  return found;
}

/** The `projects=` value of GitHub's new-issue link, from the project's URL. */
export function githubProjectIssueParameter(url: string): string | null {
  const match = /\/orgs\/([^/]+)\/projects\/(\d+)/u.exec(url);
  return match === null ? null : `${match[1]}/${match[2]}`;
}
