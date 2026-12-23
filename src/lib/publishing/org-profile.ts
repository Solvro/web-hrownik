import type { Actor } from "@/lib/actor";
import { assertActorCan } from "@/lib/actor";
import type { GithubOrgClient } from "@/lib/integrations/github";

import { describeGithubError, readTextFile } from "./github-files";
import { startMarker } from "./markers";
import type { MarkdownBlock } from "./markers";
import {
  findPublicationRecord,
  fullName,
  previewPublication,
  publish,
  requireGithubClient,
} from "./publications";
import type {
  PublicationPlan,
  PublicationPreview,
  PublicationRecord,
} from "./publications";
import {
  renderBoardSection,
  renderMembersSection,
  renderProjectsSection,
} from "./render";
import {
  loadBoardSection,
  loadMembersSection,
  loadProjectsSection,
} from "./section-data";

export const ORG_PROFILE_PATH = "profile/README.md";
export const BOARD_BLOCK = "hrownik-board-section";
export const PROJECTS_BLOCK = "hrownik-projects-section";
export const MEMBERS_BLOCK = "hrownik-members-section";

export const ORG_PROFILES = [
  { key: "public", repo: ".github", title: "Publiczny profil organizacji" },
  {
    key: "private",
    repo: ".github-private",
    title: "Profil widoczny dla członków organizacji",
  },
] as const;

export type OrgProfileKey = (typeof ORG_PROFILES)[number]["key"];

const DENIED = "Tylko zarząd może publikować dane organizacji.";

function assertCanPublish(actor: Actor) {
  assertActorCan(actor, "integrations", "write", DENIED);
}

async function planFor(
  client: GithubOrgClient,
  key: OrgProfileKey,
): Promise<PublicationPlan> {
  const profile = ORG_PROFILES.find((entry) => entry.key === key);
  if (profile === undefined) {
    throw new Error("Unknown organization profile");
  }
  const repository = { owner: client.org, repo: profile.repo };
  const [board, projects] = await Promise.all([
    loadBoardSection(),
    loadProjectsSection(),
  ]);
  const blocks: MarkdownBlock[] = [
    { name: BOARD_BLOCK, body: renderBoardSection(board.term, board.people) },
    { name: PROJECTS_BLOCK, body: renderProjectsSection(projects) },
  ];
  const notes: string[] = [];

  // Asked at every publication: a repository can be made public at any time.
  const { data } = await client.octokit.rest.repos.get(repository);
  if (data.private) {
    blocks.push({
      name: MEMBERS_BLOCK,
      body: renderMembersSection(await loadMembersSection()),
    });
  } else {
    const file = await readTextFile(
      client.octokit,
      repository,
      ORG_PROFILE_PATH,
    );
    if (file?.content.includes(startMarker(MEMBERS_BLOCK)) === true) {
      notes.push(
        `Lista członków trafia tylko do prywatnego repozytorium. Usuń z tego pliku znaczniki ${MEMBERS_BLOCK}.`,
      );
    }
  }
  return { repository, path: ORG_PROFILE_PATH, blocks, notes };
}

export interface OrgProfileState {
  key: OrgProfileKey;
  title: string;
  repository: string;
  preview: PublicationPreview;
  record: PublicationRecord | null;
}

export async function loadOrgProfiles(
  actor: Actor,
): Promise<OrgProfileState[]> {
  assertCanPublish(actor);
  const client = await requireGithubClient();
  return Promise.all(
    ORG_PROFILES.map(async ({ key, repo, title }) => {
      const repository = fullName({ owner: client.org, repo });
      return {
        key,
        title,
        repository,
        preview: await previewProfile(client, key),
        record: await findPublicationRecord(repository),
      };
    }),
  );
}

async function previewProfile(
  client: GithubOrgClient,
  key: OrgProfileKey,
): Promise<PublicationPreview> {
  try {
    return await previewPublication(client, await planFor(client, key));
  } catch (error) {
    console.warn("[publishing] organization profile failed", key, error);
    return { state: "error", message: describeGithubError(error), notes: [] };
  }
}

export async function previewOrgProfile(
  actor: Actor,
  key: OrgProfileKey,
): Promise<PublicationPreview> {
  assertCanPublish(actor);
  return previewProfile(await requireGithubClient(), key);
}

export async function publishOrgProfile(
  actor: Actor,
  key: OrgProfileKey,
  fingerprint: string,
) {
  assertCanPublish(actor);
  const client = await requireGithubClient();
  return publish(client, await planFor(client, key), { fingerprint });
}
