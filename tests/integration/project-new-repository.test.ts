import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  assignRepoToTeams,
  createNewProjectRepository,
  createProject,
  listRepositoryTemplates,
  previewAssignRepoToTeams,
  previewNewRepository,
} from "@/actions/projects";
import { db } from "@/db";
import { accessEvent } from "@/db/schema/access";
import {
  githubTeamRepoPermission,
  projectRepository,
  teamRepository,
} from "@/db/schema/github";
import { project, team } from "@/db/schema/projects";
import { githubAccessProvider } from "@/lib/access/providers/github";
import { registerAccessProvider } from "@/lib/access/providers/registry";
import * as createRepo from "@/lib/integrations/github-create-repo";
import * as githubOrg from "@/lib/integrations/github-org";
import { OperationError } from "@/lib/operation-error";
import {
  REPOSITORY_CHECK_FAILED_PREFIX,
  REPOSITORY_NAME_TAKEN_MESSAGE,
} from "@/lib/schemas/repositories";
import type { NewRepositoryValues } from "@/lib/schemas/repositories";

import { githubTeam } from "../fixtures/access";
import type { FakeOrgWorld } from "../fixtures/fake-github-org";
import {
  addTeam,
  createWorld,
  installFakeGithubOrg,
} from "../fixtures/fake-github-org";
import { insertRule, resetAccessTables } from "./access-helpers";
import { scanGithub } from "./github-helpers";
import {
  createMemberWithoutGrants,
  createProjectLeader,
  getAdminMemberId,
} from "./helpers";

const current = vi.hoisted(() => ({ memberId: "" }));

vi.mock("@/lib/current-member", () => ({
  getCurrentMember: async () => ({
    id: current.memberId === "" ? await getAdminMemberId() : current.memberId,
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", () => ({
  after: (task: () => Promise<void>) => void task(),
}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`NEXT_REDIRECT ${path}`);
  },
}));
vi.mock("@/lib/integrations/github-activity", () => ({
  syncRepositories: vi.fn(),
}));
vi.mock("@/lib/integrations/github", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/integrations/github")>()),
  isGithubConfigured: () => true,
  getGithubOrgName: () => "Solvro",
  clearOrgReposCache: vi.fn(),
}));
vi.mock("@/lib/integrations/github-create-repo");
vi.mock("@/lib/integrations/github-org", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@/lib/integrations/github-org")>();
  const replaced = Object.fromEntries(
    Object.entries(original)
      .filter(
        ([name, value]) => typeof value === "function" && /^[a-z]/.test(name),
      )
      .map(([name]) => [name, vi.fn()]),
  );
  return { ...original, ...replaced };
});

const TEMPLATE = {
  id: 77,
  fullName: "Solvro/web-template",
  description: "Next.js",
  language: "TypeScript",
};

let world: FakeOrgWorld;
let templates = [TEMPLATE];
/** Lower-cased name → the full name it leads to now. */
let existing = new Map<string, string>();
let nextRepoId = 5000;

const make = async (name: string) => {
  await Promise.resolve();
  nextRepoId += 1;
  existing.set(name.toLowerCase(), `Solvro/${name}`);
  world.repoIds.set(`Solvro/${name}`, nextRepoId);
  return {
    id: nextRepoId,
    fullName: `Solvro/${name}`,
    htmlUrl: `https://github.com/Solvro/${name}`,
  };
};

function installGithubRepos() {
  vi.mocked(createRepo.listTemplateRepositories).mockImplementation(
    // eslint-disable-next-line @typescript-eslint/require-await
    async () => templates,
  );
  vi.mocked(createRepo.findOrgRepository).mockImplementation(
    // eslint-disable-next-line @typescript-eslint/require-await
    async (name) => existing.get(name.toLowerCase()) ?? null,
  );
  vi.mocked(createRepo.createOrgRepository).mockImplementation(async (input) =>
    make(input.name),
  );
  vi.mocked(createRepo.generateOrgRepository).mockImplementation(
    async (_template, input) => make(input.name),
  );
}

const unique = (prefix: string) => `${prefix}-${randomUUID().slice(0, 8)}`;

async function insertProject(visibility: "internal" | "public" = "internal") {
  const slug = unique("nr");
  const [row] = await db
    .insert(project)
    .values({ name: slug, slug, visibility })
    .returning();
  return row;
}

function values(overrides: Partial<NewRepositoryValues> = {}) {
  return {
    name: unique("repo"),
    description: "",
    visibility: "private" as const,
    templateId: "",
    teams: [],
    ...overrides,
  } satisfies NewRepositoryValues;
}

async function linked(projectId: string) {
  return db.query.projectRepository.findMany({
    where: eq(projectRepository.projectId, projectId),
  });
}

function projectInput(slug: string) {
  return {
    name: slug,
    slug,
    status: "active" as const,
    startedAt: "",
    visibility: "internal" as const,
    productionUrl: "",
    driveFolderUrl: "",
    projectCardDriveUrl: "",
    reportDriveUrl: "",
    leaderboardLimit: 5,
    leaderboardIncludeExternal: true,
    leaderboardIncludeBots: false,
    repositoryIds: [],
    projectRoles: [],
  };
}

describe("creating a repository for a project", () => {
  beforeEach(async () => {
    await resetAccessTables();
    await db.delete(githubTeamRepoPermission);
    current.memberId = "";
    templates = [TEMPLATE];
    existing = new Map();
    world = createWorld();
    installFakeGithubOrg(world, vi.mocked(githubOrg));
    registerAccessProvider(githubAccessProvider);
    vi.mocked(createRepo.findOrgRepository).mockReset();
    vi.mocked(createRepo.listTemplateRepositories).mockReset();
    vi.mocked(createRepo.createOrgRepository).mockReset();
    vi.mocked(createRepo.generateOrgRepository).mockReset();
    installGithubRepos();
  });

  describe("permissions and validation", () => {
    it("refuses a project leader without projects:write and creates nothing", async () => {
      const projectRow = await insertProject();
      current.memberId = await createProjectLeader(projectRow.id);
      await expect(
        previewNewRepository(projectRow.id, values()),
      ).rejects.toThrow("Repozytorium na GitHubie może utworzyć tylko zarząd.");
      await expect(
        createNewProjectRepository(projectRow.id, values(), "x"),
      ).rejects.toThrow("tylko zarząd");
      expect(createRepo.createOrgRepository).not.toHaveBeenCalled();
    });

    it("lists templates only for the board, when the dialog asks", async () => {
      const projectRow = await insertProject();
      expect(await listRepositoryTemplates()).toMatchObject({
        failed: false,
        templates: [{ id: "77", fullName: "Solvro/web-template" }],
      });
      current.memberId = await createProjectLeader(projectRow.id);
      await expect(listRepositoryTemplates()).rejects.toThrow("tylko zarząd");
      vi.mocked(createRepo.listTemplateRepositories).mockRejectedValueOnce(
        new Error("down"),
      );
      current.memberId = "";
      expect(await listRepositoryTemplates()).toEqual({
        templates: [],
        failed: true,
      });
    });

    it("refuses a member without any grants", async () => {
      const projectRow = await insertProject();
      current.memberId = await createMemberWithoutGrants();
      await expect(
        previewNewRepository(projectRow.id, values()),
      ).rejects.toThrow();
      expect(createRepo.createOrgRepository).not.toHaveBeenCalled();
    });

    it.each(["Moje Repo!", "ąę", "..", "", "x.git", "a".repeat(101)])(
      "validates the name %j on the server",
      async (name) => {
        const projectRow = await insertProject();
        await expect(
          previewNewRepository(projectRow.id, values({ name })),
        ).rejects.toThrow();
        expect(createRepo.findOrgRepository).not.toHaveBeenCalled();
      },
    );

    it("refuses a name that is already taken, however it is cased", async () => {
      const projectRow = await insertProject();
      existing.set("taken", "Solvro/taken");
      await expect(
        previewNewRepository(projectRow.id, values({ name: "Taken" })),
      ).rejects.toThrow(REPOSITORY_NAME_TAKEN_MESSAGE);
    });

    it("refuses a name that leads to a renamed repository, naming it", async () => {
      const projectRow = await insertProject();
      existing.set("old-name", "Solvro/new-name");
      await expect(
        previewNewRepository(projectRow.id, values({ name: "old-name" })),
      ).rejects.toThrow(
        /Nazwa old-name prowadzi do repozytorium Solvro\/new-name/,
      );
    });

    it("refuses a project that no longer exists before asking GitHub", async () => {
      await expect(
        previewNewRepository(randomUUID(), values()),
      ).rejects.toThrow("Nie znaleziono projektu.");
      expect(createRepo.findOrgRepository).not.toHaveBeenCalled();
      expect(createRepo.listTemplateRepositories).not.toHaveBeenCalled();
    });

    it("keeps the description to one line", async () => {
      const projectRow = await insertProject();
      const plan = await previewNewRepository(
        projectRow.id,
        values({ description: " Pierwsza\r\n\n  druga\tlinia \u0000 koniec " }),
      );
      expect(plan.description).toBe("Pierwsza druga linia koniec");
    });

    it("refuses a template that is no longer one, and a foreign team", async () => {
      const projectRow = await insertProject();
      await expect(
        previewNewRepository(projectRow.id, values({ templateId: "999" })),
      ).rejects.toThrow("Ten szablon nie jest już dostępny");
      const other = await insertProject();
      const [foreign] = await db
        .insert(team)
        .values({ projectId: other.id, name: "Obcy" })
        .returning();
      await expect(
        previewNewRepository(
          projectRow.id,
          values({ teams: [{ teamId: foreign.id, permission: "push" }] }),
        ),
      ).rejects.toThrow("nie należy do tego projektu");
    });
  });

  describe("creating", () => {
    it("creates an empty repository with a README, links it and records who did it", async () => {
      const projectRow = await insertProject();
      const input = values({ name: "empty-one" });
      const plan = await previewNewRepository(projectRow.id, input);
      expect(plan).toMatchObject({
        fullName: "Solvro/empty-one",
        template: null,
        visibility: "private",
      });
      const created = await createNewProjectRepository(
        projectRow.id,
        input,
        plan.fingerprint,
      );
      expect(created.fullName).toBe("Solvro/empty-one");
      expect(createRepo.generateOrgRepository).not.toHaveBeenCalled();
      expect(createRepo.createOrgRepository).toHaveBeenCalledWith({
        name: "empty-one",
        description: "",
        private: true,
      });
      const rows = await linked(projectRow.id);
      expect(rows).toHaveLength(1);
      expect(rows[0].githubRepoId).toBe(String(nextRepoId));
      const events = await db
        .select()
        .from(accessEvent)
        .where(eq(accessEvent.action, "create_repository"));
      expect(events.at(-1)).toMatchObject({
        targetKind: "github_repo",
        targetId: String(nextRepoId),
        triggeredByMemberId: await getAdminMemberId(),
      });
    });

    it("generates from the template, public when asked", async () => {
      const projectRow = await insertProject("public");
      const input = values({
        name: "from-template",
        templateId: "77",
        visibility: "public",
        description: "Opis",
      });
      const plan = await previewNewRepository(projectRow.id, input);
      expect(plan.template).toEqual({
        id: 77,
        fullName: "Solvro/web-template",
      });
      await createNewProjectRepository(projectRow.id, input, plan.fingerprint);
      expect(createRepo.generateOrgRepository).toHaveBeenCalledWith(
        { id: 77, fullName: "Solvro/web-template" },
        { name: "from-template", description: "Opis", private: false },
      );
      expect(createRepo.createOrgRepository).not.toHaveBeenCalled();
    });

    it("executes only the confirmed plan", async () => {
      const projectRow = await insertProject();
      const input = values({ name: "confirmed", templateId: "77" });
      const plan = await previewNewRepository(projectRow.id, input);

      await expect(
        createNewProjectRepository(
          projectRow.id,
          { ...input, visibility: "public" },
          plan.fingerprint,
        ),
      ).rejects.toThrow("Plan się zmienił");
      await expect(
        createNewProjectRepository(
          projectRow.id,
          { ...input, templateId: "" },
          plan.fingerprint,
        ),
      ).rejects.toThrow("Plan się zmienił");
      // The template stops being one between the preview and the click.
      templates = [];
      await expect(
        createNewProjectRepository(projectRow.id, input, plan.fingerprint),
      ).rejects.toThrow("Ten szablon nie jest już dostępny");
      expect(createRepo.generateOrgRepository).not.toHaveBeenCalled();
      expect(createRepo.createOrgRepository).not.toHaveBeenCalled();
      expect(await linked(projectRow.id)).toEqual([]);
    });

    it("does not create a second repository on a double submit", async () => {
      const projectRow = await insertProject();
      const input = values({ name: "double" });
      const plan = await previewNewRepository(projectRow.id, input);
      const results = await Promise.allSettled([
        createNewProjectRepository(projectRow.id, input, plan.fingerprint),
        createNewProjectRepository(projectRow.id, input, plan.fingerprint),
      ]);
      expect(
        results.filter(({ status }) => status === "fulfilled"),
      ).toHaveLength(1);
      expect(createRepo.createOrgRepository).toHaveBeenCalledTimes(1);
      // Later on the name is simply taken.
      await expect(
        createNewProjectRepository(projectRow.id, input, plan.fingerprint),
      ).rejects.toThrow(REPOSITORY_NAME_TAKEN_MESSAGE);
      expect(createRepo.createOrgRepository).toHaveBeenCalledTimes(1);
      expect(await linked(projectRow.id)).toHaveLength(1);
    });

    it("tells where the repository is when linking fails", async () => {
      const projectRow = await insertProject();
      const other = await insertProject();
      const input = values({ name: "unlinkable" });
      const plan = await previewNewRepository(projectRow.id, input);
      // Another project already holds the id GitHub is about to hand out.
      await db.insert(projectRepository).values({
        projectId: other.id,
        githubRepoFullName: "Solvro/somewhere",
        githubRepoId: String(nextRepoId + 1),
      });
      await expect(
        createNewProjectRepository(projectRow.id, input, plan.fingerprint),
      ).rejects.toThrow(
        /Solvro\/unlinkable powstało na GitHubie \(https:\/\/github.com\/Solvro\/unlinkable\), ale nie udało się/,
      );
      expect(createRepo.createOrgRepository).toHaveBeenCalledTimes(1);
      expect(await linked(projectRow.id)).toEqual([]);
    });
  });

  describe("teams", () => {
    it("sets the team permissions through the confirmed access flow", async () => {
      const projectRow = await insertProject();
      addTeam(world, 7, "app-backend");
      const [teamRow] = await db
        .insert(team)
        .values({ projectId: projectRow.id, name: "Backend" })
        .returning();
      await insertRule(githubTeam("7"), {
        subjectType: "team",
        subjectId: teamRow.id,
        level: "member",
      });
      await scanGithub();

      const input = values({
        name: "with-team",
        teams: [{ teamId: teamRow.id, permission: "maintain" }],
      });
      const plan = await previewNewRepository(projectRow.id, input);
      expect(plan.teams).toEqual([
        { teamId: teamRow.id, teamName: "Backend", permission: "maintain" },
      ]);
      const created = await createNewProjectRepository(
        projectRow.id,
        input,
        plan.fingerprint,
      );
      // Creating alone gives the team nothing: that waits for confirmation.
      expect(world.teamRepos.get(7)?.get("Solvro/with-team")).toBeUndefined();
      expect(await db.select().from(teamRepository)).toEqual([]);

      const preview = await previewAssignRepoToTeams(
        created.projectRepositoryId,
        input.teams,
      );
      const github = preview.providers.find(({ key }) => key === "github");
      expect(github?.operations.map(({ kind }) => kind)).toContain(
        "set_target_permission",
      );
      expect(world.teamRepos.get(7)?.get("Solvro/with-team")).toBeUndefined();

      await assignRepoToTeams(created.projectRepositoryId, input.teams, {
        github: { apply: true, fingerprint: github?.fingerprint ?? "" },
      });
      expect(world.teamRepos.get(7)?.get("Solvro/with-team")).toBe("maintain");
      const rows = await db.select().from(teamRepository);
      expect(rows).toMatchObject([
        { teamId: teamRow.id, permission: "maintain" },
      ]);
    });
  });

  describe("with a new project", () => {
    it("saves the project and creates the confirmed repository", async () => {
      const slug = unique("np");
      const newRepository = values({ name: slug });
      const plan = await previewNewRepository(null, newRepository);
      const result = await createProject(
        { ...projectInput(slug), newRepository },
        { newRepositoryFingerprint: plan.fingerprint },
      );
      expect(result.createdRepository).toBe(`Solvro/${slug}`);
      expect(result.githubNotices).toEqual([]);
      const saved = await db.query.project.findFirst({
        where: eq(project.slug, slug),
      });
      expect(await linked(saved?.id ?? "")).toHaveLength(1);
    });

    it("saves nothing when the plan is not the confirmed one", async () => {
      const slug = unique("np");
      const newRepository = values({ name: slug });
      const plan = await previewNewRepository(null, newRepository);
      await expect(
        createProject(
          {
            ...projectInput(slug),
            newRepository: { ...newRepository, visibility: "public" },
          },
          { newRepositoryFingerprint: plan.fingerprint },
        ),
      ).rejects.toThrow("Plan się zmienił");
      expect(
        await db.query.project.findFirst({ where: eq(project.slug, slug) }),
      ).toBeUndefined();
    });

    it("passes the may-exist warning of a lost response to the notices", async () => {
      const slug = unique("np");
      const newRepository = values({ name: slug });
      const plan = await previewNewRepository(null, newRepository);
      vi.mocked(createRepo.createOrgRepository).mockRejectedValueOnce(
        new OperationError(
          "conflict",
          "Repozytorium Solvro/x mogło jednak powstać (https://github.com/Solvro/x).",
        ),
      );
      const result = await createProject(
        { ...projectInput(slug), newRepository },
        { newRepositoryFingerprint: plan.fingerprint },
      );
      expect(result.githubNotices).toEqual([
        "Repozytorium Solvro/x mogło jednak powstać (https://github.com/Solvro/x).",
      ]);
    });

    it("refuses the save, saving nothing, when the check fails", async () => {
      const slug = unique("np");
      const newRepository = values({ name: slug });
      const plan = await previewNewRepository(null, newRepository);
      existing.set(slug, `Solvro/${slug}`);
      await expect(
        createProject(
          { ...projectInput(slug), newRepository },
          { newRepositoryFingerprint: plan.fingerprint },
        ),
      ).rejects.toThrow(REPOSITORY_CHECK_FAILED_PREFIX);
      expect(
        await db.query.project.findFirst({ where: eq(project.slug, slug) }),
      ).toBeUndefined();
    });

    it("keeps the saved project and reports a GitHub failure", async () => {
      const slug = unique("np");
      const newRepository = values({ name: slug });
      const plan = await previewNewRepository(null, newRepository);
      vi.mocked(createRepo.createOrgRepository).mockRejectedValueOnce(
        new Error("boom"),
      );
      const result = await createProject(
        { ...projectInput(slug), newRepository },
        { newRepositoryFingerprint: plan.fingerprint },
      );
      expect(result.createdRepository).toBeNull();
      expect(result.githubNotices.join(" ")).toContain(
        "Nie udało się utworzyć repozytorium",
      );
      expect(
        await db.query.project.findFirst({ where: eq(project.slug, slug) }),
      ).toBeDefined();
    });

    it("refuses a project leader's repository request", async () => {
      const projectRow = await insertProject();
      current.memberId = await createProjectLeader(projectRow.id);
      await expect(
        createProject(
          { ...projectInput(unique("np")), newRepository: values() },
          { newRepositoryFingerprint: "x" },
        ),
      ).rejects.toThrow();
      expect(createRepo.createOrgRepository).not.toHaveBeenCalled();
    });
  });
});
