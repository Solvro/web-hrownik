import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { db } from "@/db";
import { externalAccount } from "@/db/schema/access";
import { projectRepository } from "@/db/schema/github";
import { member } from "@/db/schema/members";
import { project, team, teamMember } from "@/db/schema/projects";
import { publicationTarget } from "@/db/schema/publishing";
import { roleDefinition } from "@/db/schema/roles";
import { loadActor } from "@/lib/actor";
import { getGithubOrgClient } from "@/lib/integrations/github";
import {
  loadOrgProfiles,
  previewOrgProfile,
  publishOrgProfile,
} from "@/lib/publishing/org-profile";
import type { OrgProfileKey } from "@/lib/publishing/org-profile";
import type { PublicationPreview } from "@/lib/publishing/publications";
import {
  loadReadmeRepositories,
  previewReadme,
  publishChangedReadmes,
  publishReadme,
  setReadmeAutoUpdate,
} from "@/lib/publishing/readme";
import { removeWithdrawnData } from "@/lib/publishing/removals";

import { createFakeRepositories } from "../fixtures/fake-repositories";
import type {
  FakeRepositories,
  FakeRepository,
} from "../fixtures/fake-repositories";
import {
  createMemberWithoutGrants,
  createProjectLeader,
  getAdminMemberId,
  resetMembersAndSections,
} from "./helpers";

vi.mock("@/lib/integrations/github", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/integrations/github")>()),
  getGithubOrgClient: vi.fn(),
}));

const START = "<!-- hrownik-team-section-start -->";
const END = "<!-- hrownik-team-section-end -->";
const README = `# Projekt\n\n${START}\n${END}\n\nKoniec\n`;
const ORG_README = ["board", "projects", "members"]
  .map(
    (block) =>
      `<!-- hrownik-${block}-section-start -->\n<!-- hrownik-${block}-section-end -->`,
  )
  .join("\n\n");

let github: FakeRepositories;
let projectId = "";
let repositoryId = "";

function useGithub(fake: FakeRepositories) {
  github = fake;
  vi.mocked(getGithubOrgClient).mockResolvedValue({
    octokit: fake.octokit,
    org: "Solvro",
  });
}

function readme(): string {
  return github.repositories.get("Solvro/app")?.files["README.md"] ?? "";
}

async function record(repository = "Solvro/app") {
  return db.query.publicationTarget.findFirst({
    where: eq(publicationTarget.repository, repository),
  });
}

async function admin() {
  return loadActor(await getAdminMemberId(), "ui");
}

function fingerprintOf(preview: PublicationPreview): string {
  return preview.state === "changes" ? preview.fingerprint : "";
}

function repositoryNamed(name: string): FakeRepository {
  const found = github.repositories.get(name);
  if (found === undefined) {
    throw new Error(name);
  }
  return found;
}

async function publishProfile(key: OrgProfileKey, repository: string) {
  const actor = await admin();
  const preview = await previewOrgProfile(actor, key);
  await publishOrgProfile(actor, key, fingerprintOf(preview));
  return {
    preview,
    content: repositoryNamed(repository).files["profile/README.md"],
  };
}

/** Previews and publishes what the preview showed. */
async function publishNow() {
  const actor = await admin();
  const preview = await previewReadme(actor, repositoryId);
  return publishReadme(actor, repositoryId, fingerprintOf(preview));
}

describe("publishing", () => {
  beforeAll(async () => {
    await resetMembersAndSections();
    const role = await db.query.roleDefinition.findFirst({
      where: eq(roleDefinition.scope, "project_team"),
    });
    const [app] = await db
      .insert(project)
      .values({ name: "Apka", slug: "apka", visibility: "public" })
      .returning();
    projectId = app.id;
    const [row] = await db
      .insert(projectRepository)
      .values({
        projectId,
        githubRepoFullName: "Solvro/app",
        githubRepoId: "900001",
      })
      .returning();
    repositoryId = row.id;
    const [web] = await db
      .insert(team)
      .values({ projectId, name: "Web" })
      .returning();
    const people = await db
      .insert(member)
      .values([
        { fullName: "Jawna Osoba", showOnWebsite: true, status: "active" },
        {
          fullName: "Skryta Osoba",
          status: "active",
          githubUsername: "wpisany-recznie",
        },
        { fullName: "Trzecia Osoba", status: "active" },
      ])
      .returning();
    await db.insert(externalAccount).values({
      provider: "github",
      externalId: "7001",
      handle: "skryty",
      memberId: people[1].id,
      disposition: "linked",
    });
    await db.insert(teamMember).values(
      people.map(({ id }) => ({
        teamId: web.id,
        memberId: id,
        roleDefinitionId: role?.id ?? "",
      })),
    );
  });

  beforeEach(async () => {
    await db.delete(publicationTarget);
    await db
      .update(project)
      .set({ readmeAutoUpdate: false, status: "active", visibility: "public" });
    for (const [fullName, showOnWebsite] of [
      ["Jawna Osoba", true],
      ["Skryta Osoba", false],
      ["Trzecia Osoba", false],
    ] as const) {
      await db
        .update(member)
        .set({ showOnWebsite, status: "active" })
        .where(eq(member.fullName, fullName));
    }
    useGithub(
      createFakeRepositories({
        "Solvro/app": { files: { "README.md": README } },
        "Solvro/.github": { files: { "profile/README.md": ORG_README } },
        "Solvro/.github-private": {
          private: true,
          files: { "profile/README.md": ORG_README },
        },
      }),
    );
  });

  it("commits the team with consent applied, and nothing when unchanged", async () => {
    await expect(publishNow()).resolves.toMatchObject({ status: "committed" });

    expect(readme()).toMatch(/^# Projekt\n\n<!-- hrownik-team/);
    expect(readme().endsWith(`${END}\n\nKoniec\n`)).toBe(true);
    expect(readme()).toContain("- Jawna Osoba — ");
    expect(readme()).toContain("- [skryty](https://github.com/skryty)");
    for (const hidden of ["Skryta", "Trzecia", "wpisany-recznie"]) {
      expect(readme()).not.toContain(hidden);
    }
    expect(await record()).toMatchObject({
      lastCommitSha: "commit-1",
      lastError: null,
    });

    await expect(publishNow()).resolves.toEqual({ status: "unchanged" });
    expect(github.commits).toHaveLength(1);
  });

  it("refuses to publish something else than what was previewed", async () => {
    const actor = await admin();
    const preview = await previewReadme(actor, repositoryId);
    expect(preview.state).toBe("changes");
    await db
      .update(project)
      .set({ status: "completed" })
      .where(eq(project.id, projectId));

    await expect(
      publishReadme(actor, repositoryId, fingerprintOf(preview)),
    ).rejects.toThrow("podglądu");
    expect(github.commits).toHaveLength(0);
  });

  it("retries once when the file changed under it", async () => {
    github.failNextWrite.push({
      status: 409,
      body: { message: "sha mismatch" },
    });
    await expect(publishNow()).resolves.toMatchObject({ status: "committed" });
    expect(github.commits).toHaveLength(1);
  });

  it("gives up after a second conflict and records why", async () => {
    const conflict = { status: 409, body: { message: "sha mismatch" } };
    github.failNextWrite.push(conflict, conflict);
    await expect(publishNow()).rejects.toMatchObject({ code: "invalid" });
    const saved = await record();
    expect(saved?.lastError).toContain("GitHub odrzucił");
  });

  it("opens one pull request for a protected branch and reuses it", async () => {
    repositoryNamed("Solvro/app").protected = true;

    await expect(publishNow()).resolves.toMatchObject({
      status: "pull_request",
      number: 1,
    });
    await expect(publishNow()).resolves.toMatchObject({
      status: "pull_request",
      number: 1,
      commitSha: null,
    });
    expect(github.pulls).toMatchObject([{ head: "hrownik/team-section" }]);
    expect(github.commits).toMatchObject([{ branch: "hrownik/team-section" }]);
    expect(readme()).toBe(README);
    expect(await record()).toMatchObject({ pullRequestNumber: 1 });
  });

  it("closes the pull request once the default branch is up to date", async () => {
    repositoryNamed("Solvro/app").protected = true;
    await publishNow();
    const merged = github.branches.get("Solvro/app:hrownik/team-section");
    repositoryNamed("Solvro/app").files = { ...merged };

    await expect(publishNow()).resolves.toEqual({ status: "unchanged" });
    expect(github.pulls[0].state).toBe("closed");
    expect(await record()).toMatchObject({ pullRequestNumber: null });
  });

  it("never writes a README without markers", async () => {
    useGithub(
      createFakeRepositories({
        "Solvro/app": { files: { "README.md": "# Bez znaczników\n" } },
      }),
    );
    await setReadmeAutoUpdate(await admin(), projectId, true);
    await publishChangedReadmes();
    await expect(publishNow()).rejects.toMatchObject({ code: "invalid" });
    expect(github.calls.every(({ method }) => method === "GET")).toBe(true);
    expect(github.commits).toHaveLength(0);
  });

  it("updates automatically only when switched on and only on changes", async () => {
    await publishChangedReadmes();
    expect(github.calls).toHaveLength(0);

    await setReadmeAutoUpdate(await admin(), projectId, true);
    await publishChangedReadmes();
    expect(github.commits).toHaveLength(1);

    const calls = github.calls.length;
    await publishChangedReadmes();
    expect(github.calls).toHaveLength(calls);

    await db
      .update(project)
      .set({ status: "completed" })
      .where(eq(project.id, projectId));
    await publishChangedReadmes();
    expect(github.commits).toHaveLength(2);
    expect(readme()).toContain("Projekt zakończony");
  });

  it("lets the project's leader publish, but nobody without that right", async () => {
    const leader = await loadActor(await createProjectLeader(projectId), "ui");
    await expect(
      loadReadmeRepositories(leader, projectId),
    ).resolves.toHaveLength(1);

    const plain = await loadActor(await createMemberWithoutGrants(), "ui");
    const denied = { code: "forbidden" };
    await expect(
      loadReadmeRepositories(plain, projectId),
    ).rejects.toMatchObject(denied);
    await expect(previewReadme(plain, repositoryId)).rejects.toMatchObject(
      denied,
    );
    await expect(publishReadme(plain, repositoryId, "")).rejects.toMatchObject(
      denied,
    );
    await expect(
      setReadmeAutoUpdate(plain, projectId, true),
    ).rejects.toMatchObject(denied);
    for (const actor of [plain, leader]) {
      await expect(loadOrgProfiles(actor)).rejects.toMatchObject(denied);
      await expect(previewOrgProfile(actor, "public")).rejects.toMatchObject(
        denied,
      );
      await expect(
        publishOrgProfile(actor, "public", ""),
      ).rejects.toMatchObject(denied);
    }
    expect(github.commits).toHaveLength(0);
  });

  it("never puts the member list into a public repository", async () => {
    const { preview, content } = await publishProfile(
      "public",
      "Solvro/.github",
    );

    expect(preview.notes).toEqual([
      expect.stringContaining("hrownik-members-section"),
    ]);
    expect(content).toContain("Apka");
    expect(content).toContain(
      "<!-- hrownik-members-section-start -->\n<!-- hrownik-members-section-end -->",
    );
    expect(content).not.toContain("Trzecia");
    expect(content).not.toContain("Skryta");
  });

  it("lists everyone in a private repository, and checks that it is private", async () => {
    const { content } = await publishProfile(
      "private",
      "Solvro/.github-private",
    );
    expect(content).toContain("Trzecia Osoba");
    expect(content).toContain("[Skryta Osoba](https://github.com/skryty)");

    const repository = repositoryNamed("Solvro/.github-private");
    repository.private = false;
    repository.files["profile/README.md"] = ORG_README;
    // A file that never had the list doesn't get one.
    const after = await publishProfile("private", "Solvro/.github-private");
    expect(after.content).not.toContain("Trzecia");
  });
  it("shows only consenting people of an internal project in a public repository", async () => {
    await db.update(project).set({ visibility: "internal" });

    const preview = await previewReadme(await admin(), repositoryId);
    expect(preview.notes).toEqual([expect.stringContaining("zgodziły")]);
    await publishNow();
    expect(readme()).toContain("Jawna Osoba");
    expect(readme()).not.toContain("skryty");

    repositoryNamed("Solvro/app").private = true;
    await publishNow();
    expect(readme()).toContain("skryty");
  });

  it("treats a repository of unknown visibility as public", async () => {
    await db.update(project).set({ visibility: "internal" });
    const fake = github;
    repositoryNamed("Solvro/app").private = true;
    vi.spyOn(fake.octokit.rest.repos, "get").mockRejectedValue(
      new Error("unavailable"),
    );
    await publishNow();
    expect(readme()).not.toContain("skryty");
  });

  it.each([
    ["withdraws consent", { showOnWebsite: false }],
    ["becomes inactive", { status: "inactive" as const }],
  ])(
    "removes a person who %s, with automatic updates off",
    async (_, change) => {
      await publishNow();
      await db
        .update(member)
        .set(change)
        .where(eq(member.fullName, "Jawna Osoba"));
      const [shown] = await loadReadmeRepositories(await admin(), projectId);
      expect(shown.stale).toBe(true);
      const [profile] = await loadOrgProfiles(await admin());
      expect(profile.stale).toBe(false);

      await removeWithdrawnData();
      expect(readme()).not.toContain("Jawna");
      expect(await record()).toMatchObject({ removalProblem: null });

      const calls = github.calls.length;
      await removeWithdrawnData();
      expect(github.calls).toHaveLength(calls);
    },
  );

  it("removes a deleted person from the organization profile too", async () => {
    const [extra] = await db
      .insert(member)
      .values({ fullName: "Usuwana Osoba", status: "active" })
      .returning();
    await publishProfile("private", "Solvro/.github-private");
    await db.delete(member).where(eq(member.id, extra.id));

    await removeWithdrawnData();
    expect(
      repositoryNamed("Solvro/.github-private").files["profile/README.md"],
    ).not.toContain("Usuwana");
  });

  it("leaves alone what was never published, changed otherwise, or still belongs", async () => {
    await removeWithdrawnData();
    expect(github.calls).toHaveLength(0);

    await publishNow();
    await publishProfile("private", "Solvro/.github-private");
    await db
      .update(project)
      .set({ status: "completed" })
      .where(eq(project.id, projectId));
    await removeWithdrawnData();
    expect(github.commits).toHaveLength(2);

    // The internal list names everyone, so consent changes nothing there.
    await db.update(member).set({ showOnWebsite: false });
    await removeWithdrawnData();
    expect(github.commits.map((commit) => commit.repository)).toEqual([
      "Solvro/app",
      "Solvro/.github-private",
      "Solvro/app",
    ]);
  });

  it("keeps a removal that failed or waits in a pull request visible", async () => {
    await publishNow();
    await db.update(member).set({ showOnWebsite: false });
    github.failNextWrite.push({ status: 403, body: { message: "Forbidden" } });
    await removeWithdrawnData();
    let saved = await record();
    expect(saved?.removalProblem).toContain("uprawnień");

    repositoryNamed("Solvro/app").protected = true;
    await removeWithdrawnData();
    saved = await record();
    expect(saved?.removalProblem).toContain("pull request");
    expect(saved?.published).toContainEqual(
      expect.objectContaining({ name: true }),
    );

    const merged = github.branches.get("Solvro/app:hrownik/team-section");
    repositoryNamed("Solvro/app").files = { ...merged };
    await removeWithdrawnData();
    expect(await record()).toMatchObject({
      removalProblem: null,
      pullRequestNumber: null,
    });
  });

  it("doesn't read a file without markers again until the section changes", async () => {
    repositoryNamed("Solvro/app").files["README.md"] = "# Bez znaczników\n";
    await setReadmeAutoUpdate(await admin(), projectId, true);
    await publishChangedReadmes();
    const calls = github.calls.length;
    const saved = await record();
    expect(saved?.skippedReason).toContain("znaczników");
    expect(saved?.lastError).toBeNull();

    await publishChangedReadmes();
    expect(github.calls).toHaveLength(calls);

    await db
      .update(project)
      .set({ status: "completed" })
      .where(eq(project.id, projectId));
    await publishChangedReadmes();
    expect(github.calls.length).toBeGreaterThan(calls);
  });

  it("empties a member list left in a repository that became public", async () => {
    await publishProfile("private", "Solvro/.github-private");
    repositoryNamed("Solvro/.github-private").private = false;

    const { content, preview } = await publishProfile(
      "private",
      "Solvro/.github-private",
    );
    expect(preview.notes).toEqual([expect.stringContaining("wyczyszczona")]);
    expect(content).not.toContain("Trzecia");
    expect(content).toContain(
      "<!-- hrownik-members-section-start -->\n<!-- hrownik-members-section-end -->",
    );
  });
});
