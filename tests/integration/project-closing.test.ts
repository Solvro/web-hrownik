/* eslint-disable @typescript-eslint/require-await -- in-memory stand-ins of async functions */
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { updateProject } from "@/actions/projects";
import { db } from "@/db";
import { member } from "@/db/schema/members";
import { project, projectClosing } from "@/db/schema/projects";
import { commitChange } from "@/lib/access/prepared-change";
import { loadActor } from "@/lib/actor";
import {
  requestReportTask,
  retryClosingReportTask,
  reviewProjectReport,
  setClosingStep,
  startProjectClosing,
  submitProjectReport,
} from "@/lib/projects/closing";
import {
  prepareAddProjectStatus,
  prepareCreateProject,
  prepareUpdateProjectDetails,
} from "@/lib/projects/operations";
import { createReportTask } from "@/lib/projects/report-task";
import type { ProjectFormValues } from "@/lib/schemas/projects";

import { createFakeGithub } from "../fixtures/fake-github";
import {
  createMemberWithoutGrants,
  createProjectLeader,
  getAdminMemberId,
} from "./helpers";

interface FakeIssue {
  number: number;
  node_id: string;
  html_url: string;
  title: string;
  body: string;
  assignees: string[];
  state: string;
}

const github = vi.hoisted(() => {
  process.env.GITHUB_REPORTS_REPOSITORY = "Solvro/zarzad";
  return {
    issues: [] as unknown[],
    down: false,
    current: "",
    privateRepo: true,
    rejected: [] as string[],
    onCreate: undefined as (() => Promise<void>) | undefined,
  };
});

const issues = github.issues as FakeIssue[];

const fake = createFakeGithub(async (url, init, body) => {
  if (github.down) {
    return { status: 500 };
  }
  const method = init.method ?? "GET";
  if (method === "GET") {
    return {
      body: url.pathname.endsWith("/issues")
        ? issues
        : { private: github.privateRepo },
    };
  }
  const input = body as Partial<FakeIssue>;
  if (method === "POST") {
    const number = issues.length + 1;
    const issue = {
      number,
      node_id: `I_${String(number)}`,
      html_url: `https://github.com/Solvro/zarzad/issues/${String(number)}`,
      title: input.title ?? "",
      body: input.body ?? "",
      assignees: input.assignees ?? [],
      state: "open",
    };
    issues.push(issue);
    await github.onCreate?.();
    const assignees = issue.assignees
      .filter((login) => !github.rejected.some((end) => login.endsWith(end)))
      .map((login) => ({ login }));
    return { status: 201, body: { ...issue, assignees } };
  }
  const found = issues.find((issue) =>
    url.pathname.endsWith(`/${issue.number}`),
  );
  Object.assign(found ?? {}, input);
  return { body: found };
});

vi.mock("@/lib/integrations/github", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/integrations/github")>()),
  isGithubConfigured: () => true,
  getGithubOrgClient: async () => ({ octokit: fake.octokit, org: "Solvro" }),
}));
vi.mock("@/lib/current-member", () => ({
  getCurrentMember: async () => ({ id: github.current }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

let board = "";
let leader = "";
let outsider = "";

const actorOf = async (memberId: string) => loadActor(memberId, "ui");

async function setUp() {
  board = await getAdminMemberId();
  outsider = await createMemberWithoutGrants();
}

function resetGithub() {
  issues.length = 0;
  Object.assign(github, {
    down: false,
    privateRepo: true,
    rejected: [],
    onCreate: undefined,
  });
}

async function createProject(
  status: "active" | "completed" = "active",
): Promise<string> {
  const slug = `closing-${randomUUID().slice(0, 8)}`;
  const [created] = await db
    .insert(project)
    .values({ name: "Projekt kończony", slug, status })
    .returning();
  leader = await createProjectLeader(created.id);
  await db
    .update(member)
    .set({ githubUsername: `lead-${slug}` })
    .where(eq(member.id, leader));
  return created.id;
}

async function setStatus(
  projectId: string,
  status: "active" | "completed",
): Promise<void> {
  const actor = await actorOf(board);
  await commitChange(
    await prepareAddProjectStatus(actor, projectId, status),
    {},
  );
}

async function setReportLink(projectId: string): Promise<void> {
  await db
    .update(project)
    .set({ reportDriveUrl: "https://docs.google.com/document/d/1" })
    .where(eq(project.id, projectId));
}

async function closingOf(projectId: string) {
  return db.query.projectClosing.findFirst({
    where: eq(projectClosing.projectId, projectId),
  });
}

async function completeSteps(projectId: string): Promise<void> {
  const actor = await actorOf(leader);
  await setReportLink(projectId);
  await setClosingStep(actor, projectId, "document", true);
  await setClosingStep(actor, projectId, "report", true);
  await submitProjectReport(actor, projectId);
}

describe("starting the closing procedure", () => {
  beforeAll(setUp);
  beforeEach(resetGithub);

  it("starts on every way of completing, but not for historical projects", async () => {
    const byHistory = await createProject();
    await setStatus(byHistory, "completed");
    expect(await closingOf(byHistory)).toBeDefined();

    const byApi = await createProject();
    const actor = await loadActor(board, "api");
    await commitChange(
      await prepareUpdateProjectDetails(actor, byApi, { status: "completed" }),
      {},
    );
    expect(await closingOf(byApi)).toBeDefined();
    expect(issues).toHaveLength(0);

    const { result } = await commitChange(
      await prepareCreateProject(await actorOf(board), {
        name: "Historyczny",
        slug: `old-${randomUUID().slice(0, 8)}`,
        status: "completed",
        visibility: "internal",
        leaderboardLimit: 5,
        leaderboardIncludeExternal: true,
        leaderboardIncludeBots: false,
        repositoryIds: [],
        projectRoles: [],
      }),
      {},
    );
    expect(await closingOf(result.project.id)).toBeUndefined();
    await startProjectClosing(await actorOf(board), result.project.id);
    expect(await closingOf(result.project.id)).toBeDefined();
  });

  it("keeps the data through reopening and continues it", async () => {
    const id = await createProject();
    await setStatus(id, "completed");
    await setClosingStep(await actorOf(leader), id, "document", true);
    await setStatus(id, "active");
    await expect(
      setClosingStep(await actorOf(leader), id, "document", false),
    ).rejects.toThrow("nie jest zakończony");
    await setStatus(id, "completed");
    const closing = await closingOf(id);
    expect(closing?.documentCreatedById).toBe(leader);
  });
});

describe("steps and review", () => {
  beforeAll(setUp);
  beforeEach(resetGithub);

  it("lets only leaders and the board work, and only the board review", async () => {
    const id = await createProject();
    await setStatus(id, "completed");
    const nobody = await actorOf(outsider);
    for (const attempt of [
      async () => setClosingStep(nobody, id, "document", true),
      async () => submitProjectReport(nobody, id),
      async () => startProjectClosing(nobody, id),
      async () => requestReportTask(nobody, id),
      async () => retryClosingReportTask(nobody, id),
    ]) {
      await expect(attempt()).rejects.toThrow("Brak uprawnień");
    }
    await completeSteps(id);
    for (const memberId of [outsider, leader]) {
      await expect(
        reviewProjectReport(await actorOf(memberId), id, {
          decision: "accepted",
          comment: "",
        }),
      ).rejects.toThrow("Tylko zarząd");
    }
  });

  it("requires the steps, returns to step 3 and accepts again", async () => {
    const id = await createProject();
    await setStatus(id, "completed");
    const lead = await actorOf(leader);
    const admin = await actorOf(board);
    await expect(submitProjectReport(lead, id)).rejects.toThrow("trzy kroki");
    await expect(setClosingStep(lead, id, "report", true)).rejects.toThrow(
      "Najpierw wklej link",
    );
    await completeSteps(id);
    await expect(setClosingStep(lead, id, "document", false)).rejects.toThrow(
      "przekazane",
    );
    await expect(
      reviewProjectReport(admin, id, { decision: "returned", comment: " " }),
    ).rejects.toThrow("Napisz, co trzeba poprawić");

    await reviewProjectReport(admin, id, {
      decision: "returned",
      comment: "Brakuje wniosków",
    });
    expect(await closingOf(id)).toMatchObject({
      review: "returned",
      reviewComment: "Brakuje wniosków",
      reportFilledAt: null,
      submittedAt: null,
    });

    await setClosingStep(lead, id, "report", true);
    await submitProjectReport(lead, id);
    await reviewProjectReport(admin, id, { decision: "accepted", comment: "" });
    expect(await closingOf(id)).toMatchObject({
      review: "accepted",
      reviewedById: board,
    });
    await expect(
      reviewProjectReport(admin, id, { decision: "returned", comment: "x" }),
    ).rejects.toThrow("nie czeka na ocenę");
  });
});

describe("report task on GitHub", () => {
  beforeAll(setUp);
  beforeEach(resetGithub);

  it("is created once, assigned to leaders, and closed on acceptance", async () => {
    const id = await createProject();
    await setStatus(id, "completed");
    const both = await Promise.all([
      createReportTask(id),
      createReportTask(id),
    ]);
    expect(both.toSorted()).toEqual(["created", "in_progress"]);
    await expect(requestReportTask(await actorOf(leader), id)).rejects.toThrow(
      "już jest na GitHubie",
    );
    expect(issues).toHaveLength(1);
    expect(issues[0].title).toBe(
      "Wypełnij sprawozdanie projektu Projekt kończony",
    );
    expect(issues[0].assignees).toEqual([expect.stringMatching(/^lead-/u)]);

    await completeSteps(id);
    await reviewProjectReport(await actorOf(board), id, {
      decision: "accepted",
      comment: "",
    });
    expect(issues[0].state).toBe("closed");
  });

  it("records a failure without blocking, and a retry succeeds", async () => {
    const id = await createProject();
    await setStatus(id, "completed");
    github.down = true;
    await createReportTask(id);
    expect(await closingOf(id)).toMatchObject({
      githubIssueUrl: null,
      githubNotice:
        "Nie udało się utworzyć zadania na GitHubie. Spróbuj ponownie.",
    });

    github.down = false;
    await requestReportTask(await actorOf(leader), id);
    expect(await closingOf(id)).toMatchObject({
      githubIssueUrl: "https://github.com/Solvro/zarzad/issues/1",
      githubNotice: null,
    });

    await completeSteps(id);
    github.down = true;
    await reviewProjectReport(await actorOf(board), id, {
      decision: "accepted",
      comment: "",
    });
    expect(await closingOf(id)).toMatchObject({
      review: "accepted",
      githubIssueClosedAt: null,
    });
    github.down = false;
    await retryClosingReportTask(await actorOf(leader), id);
    expect(issues[0].state).toBe("closed");
  });

  it("is created from the project form only when completing with the box ticked", async () => {
    const id = await createProject();
    github.current = board;
    const row = await db.query.project.findFirst({
      where: eq(project.id, id),
    });
    const values: ProjectFormValues = {
      name: "Projekt kończony",
      slug: row?.slug ?? "",
      status: "completed",
      visibility: "internal",
      leaderboardLimit: 5,
      leaderboardIncludeExternal: true,
      leaderboardIncludeBots: false,
      repositoryIds: [],
      projectRoles: [],
      createReportTask: false,
    };
    await updateProject(id, values);
    expect(issues).toHaveLength(0);
    // Saving a completed project again never creates it on the side.
    await updateProject(id, { ...values, createReportTask: true });
    expect(issues).toHaveLength(0);

    await setStatus(id, "active");
    await updateProject(id, { ...values, createReportTask: true });
    expect(issues).toHaveLength(1);
  });
});

async function changeLink(
  projectId: string,
  memberId: string,
  reportDriveUrl: string,
) {
  const actor = await loadActor(memberId, "api");
  await commitChange(
    await prepareUpdateProjectDetails(actor, projectId, { reportDriveUrl }),
    {},
  );
}

describe("a submitted report", () => {
  beforeAll(setUp);
  beforeEach(resetGithub);

  const other = "https://docs.google.com/document/d/2";

  it("keeps its link unless the board changes or returns it", async () => {
    const id = await createProject();
    await setStatus(id, "completed");
    await completeSteps(id);
    for (const url of [other, ""]) {
      await expect(changeLink(id, leader, url)).rejects.toThrow(
        "może teraz zmienić tylko zarząd",
      );
    }
    github.current = leader;
    const row = await db.query.project.findFirst({ where: eq(project.id, id) });
    await expect(
      updateProject(id, {
        name: "Projekt kończony",
        slug: row?.slug ?? "",
        status: "completed",
        visibility: "internal",
        reportDriveUrl: other,
        leaderboardLimit: 5,
        leaderboardIncludeExternal: true,
        leaderboardIncludeBots: false,
        repositoryIds: [],
        projectRoles: [],
      }),
    ).rejects.toThrow("może teraz zmienić tylko zarząd");
    await changeLink(id, board, other);
    await reviewProjectReport(await actorOf(board), id, {
      decision: "returned",
      comment: "Popraw",
    });
    await changeLink(id, leader, "https://docs.google.com/document/d/3");
  });

  it("starts a new round when completed again after acceptance", async () => {
    const id = await createProject();
    await setStatus(id, "completed");
    await createReportTask(id);
    await completeSteps(id);
    await reviewProjectReport(await actorOf(board), id, {
      decision: "accepted",
      comment: "",
    });
    const first = await closingOf(id);
    await expect(changeLink(id, leader, other)).rejects.toThrow("tylko zarząd");
    await setStatus(id, "active");
    await setStatus(id, "completed");
    const second = await closingOf(id);
    expect(second).toMatchObject({
      documentCreatedAt: null,
      reportFilledAt: null,
      submittedAt: null,
      review: null,
      githubIssueUrl: null,
      githubIssueClosedAt: null,
    });
    expect(second?.startedAt).not.toEqual(first?.startedAt);
    await changeLink(id, leader, other);
    await createReportTask(id);
    expect(issues.map((issue) => issue.state)).toEqual(["closed", "open"]);
  });
});

async function completed() {
  const id = await createProject();
  await setStatus(id, "completed");
  return id;
}

describe("report task details", () => {
  beforeAll(setUp);
  beforeEach(resetGithub);

  it("keeps the name of an internal project out of a public repository", async () => {
    github.privateRepo = false;
    const id = await completed();
    await createReportTask(id);
    const row = await db.query.project.findFirst({ where: eq(project.id, id) });
    expect(issues[0].title).toBe("Wypełnij sprawozdanie projektu");
    expect(issues[0].body).toContain(`/projects/${id}`);
    expect(issues[0].body).not.toContain(row?.slug);
  });

  it("says who GitHub did not assign", async () => {
    github.rejected = [""];
    const id = await completed();
    await createReportTask(id);
    const closing = await closingOf(id);
    expect(closing?.githubNotice).toContain("GitHub nie przypisał do zadania");
  });

  it("closes a task that was accepted while being created", async () => {
    const id = await completed();
    await completeSteps(id);
    github.onCreate = async () =>
      reviewProjectReport(await actorOf(board), id, {
        decision: "accepted",
        comment: "",
      });
    await createReportTask(id);
    expect(issues[0].state).toBe("closed");
    const closing = await closingOf(id);
    expect(closing?.githubIssueClosedAt).not.toBeNull();
  });
});
