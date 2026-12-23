/* eslint-disable @typescript-eslint/require-await -- in-memory stand-ins of async functions */
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { db } from "@/db";
import { project } from "@/db/schema/projects";
import { commitChange } from "@/lib/access/prepared-change";
import { loadActor } from "@/lib/actor";
import {
  clearOrgProjectsCache,
  githubProjectIssueParameter,
  listOrgProjects,
} from "@/lib/integrations/github-projects";
import { prepareUpdateProject } from "@/lib/projects/operations";
import type { ProjectFormValues } from "@/lib/schemas/projects";

import { createFakeGithub } from "../fixtures/fake-github";
import { createMemberWithoutGrants, getAdminMemberId } from "./helpers";

const github = vi.hoisted(() => ({
  permission: true,
  down: false,
  queries: 0,
}));

function node(number: number, title: string, closed = false) {
  const url = `https://github.com/orgs/Solvro/projects/${String(number)}`;
  return { id: `PVT_${String(number)}`, number, title, url, closed };
}

const fake = createFakeGithub((_url, _init, body) => {
  github.queries += 1;
  if (github.down) {
    return { status: 500 };
  }
  const { cursor } = (body as { variables: { cursor: string | null } })
    .variables;
  return {
    body: {
      data: {
        organization: {
          projectsV2:
            cursor === null
              ? {
                  pageInfo: { hasNextPage: true, endCursor: "next" },
                  nodes: [node(2, "Zebra"), node(3, "Stara", true), null],
                }
              : {
                  pageInfo: { hasNextPage: false, endCursor: null },
                  nodes: [node(1, "Alfa")],
                },
        },
      },
    },
  };
});

vi.mock("@/lib/integrations/github", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/integrations/github")>()),
  isGithubConfigured: () => true,
  getGithubOrgClient: async () => ({ octokit: fake.octokit, org: "Solvro" }),
}));

vi.mock("@/lib/integrations/github-org", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/integrations/github-org")>()),
  getInstallationHealth: async () => ({
    permissions: github.permission ? { organization_projects: "read" } : {},
  }),
}));

function resetGithub() {
  clearOrgProjectsCache();
  Object.assign(github, { permission: true, down: false, queries: 0 });
}

describe("listOrgProjects", () => {
  beforeEach(resetGithub);

  it("lists open projects from every page and caches them", async () => {
    const result = await listOrgProjects();
    expect(
      result.status === "ok" && result.projects.map((entry) => entry.title),
    ).toEqual(["Alfa", "Zebra"]);
    await listOrgProjects();
    expect(github.queries).toBe(2);
  });

  it("reports a missing permission and an unreachable GitHub", async () => {
    github.permission = false;
    expect(await listOrgProjects()).toEqual({ status: "forbidden" });
    github.permission = true;
    github.down = true;
    expect(await listOrgProjects()).toEqual({ status: "error" });
  });
});

describe("connecting a project", () => {
  beforeEach(resetGithub);
  const slug = `gh-project-${randomUUID().slice(0, 8)}`;
  let projectId = "";

  beforeAll(async () => {
    const [created] = await db
      .insert(project)
      .values({ name: "Projekt z tablicą", slug })
      .returning();
    projectId = created.id;
  });

  async function save(
    githubProjectId?: string,
    memberId?: string,
  ): Promise<void> {
    const values: ProjectFormValues = {
      name: "Projekt z tablicą",
      slug,
      status: "active",
      startedAt: "",
      visibility: "internal",
      leaderboardLimit: 5,
      leaderboardIncludeExternal: true,
      leaderboardIncludeBots: false,
      repositoryIds: [],
      projectRoles: [],
      githubProjectId,
    };
    const actor = await loadActor(memberId ?? (await getAdminMemberId()), "ui");
    await commitChange(
      await prepareUpdateProject(actor, projectId, values),
      {},
    );
  }

  async function stored() {
    return db.query.project.findFirst({ where: eq(project.id, projectId) });
  }

  it("stores what GitHub says, keeps it while GitHub is down, and clears it", async () => {
    await save("PVT_2");
    expect(await stored()).toMatchObject({
      githubProjectNodeId: "PVT_2",
      githubProjectNumber: 2,
      githubProjectTitle: "Zebra",
      githubProjectUrl: "https://github.com/orgs/Solvro/projects/2",
    });

    clearOrgProjectsCache();
    github.down = true;
    await save("PVT_2");
    await save();
    await expect(save("PVT_1")).rejects.toThrow("Nie udało się pobrać");
    const kept = await stored();
    expect(kept?.githubProjectNumber).toBe(2);

    await save("");
    const cleared = await stored();
    expect(cleared?.githubProjectUrl).toBeNull();
  });

  it("refuses an unknown project and a person who can't manage", async () => {
    await expect(save("PVT_99")).rejects.toThrow("Nie znaleziono tej tablicy");
    await expect(
      save("PVT_1", await createMemberWithoutGrants()),
    ).rejects.toThrow("Brak uprawnień");
  });

  it("builds the new-issue parameter from the project URL", () => {
    expect(
      githubProjectIssueParameter("https://github.com/orgs/Solvro/projects/12"),
    ).toBe("Solvro/12");
  });
});
