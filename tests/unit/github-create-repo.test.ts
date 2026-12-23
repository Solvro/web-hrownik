import { beforeEach, describe, expect, it, vi } from "vitest";

import * as github from "@/lib/integrations/github";
import {
  createOrgRepository,
  findOrgRepository,
  generateOrgRepository,
  listTemplateRepositories,
} from "@/lib/integrations/github-create-repo";
import {
  defaultRepositoryVisibility,
  newRepositorySchema,
  repositoryNameSchema,
} from "@/lib/schemas/repositories";

import type { FakeHandler } from "../fixtures/fake-github";
import { createFakeGithub } from "../fixtures/fake-github";

vi.mock("@/lib/integrations/github", () => ({ getGithubOrgClient: vi.fn() }));

function useGithub(handler: FakeHandler) {
  const fake = createFakeGithub(handler);
  vi.mocked(github.getGithubOrgClient).mockResolvedValue({
    octokit: fake.octokit,
    org: "Solvro",
  });
  return fake;
}

const created = {
  id: 9,
  full_name: "Solvro/new",
  html_url: "https://github.com/Solvro/new",
};

describe("repository names", () => {
  it.each(["web-app", "App_2.0", "a", ".github", "x".repeat(100)])(
    "accepts %j",
    (name) => {
      expect(repositoryNameSchema.safeParse(name).success).toBe(true);
    },
  );
  it.each([
    "",
    " ",
    "a b",
    "zażółć",
    "..",
    ".",
    "repo.git",
    "REPO.GIT",
    "x".repeat(101),
    "a/b",
  ])("rejects %j", (name) => {
    expect(repositoryNameSchema.safeParse(name).success).toBe(false);
  });
  it("collapses the description to one line", () => {
    const parsed = newRepositorySchema.parse({
      name: "x",
      description: " a\r\n\nb\tc \u0000d ",
      visibility: "private",
      templateId: "",
      teams: [],
    });
    expect(parsed.description).toBe("a b c d");
  });
  it("follows the project's visibility", () => {
    expect(defaultRepositoryVisibility("internal")).toBe("private");
    expect(defaultRepositoryVisibility("public")).toBe("public");
  });
});

describe("github repository creation calls", () => {
  beforeEach(() => {
    vi.mocked(github.getGithubOrgClient).mockReset();
  });

  it("lists only unarchived template repositories", async () => {
    useGithub(() => ({
      body: [
        {
          id: 2,
          full_name: "Solvro/b-template",
          is_template: true,
          archived: false,
          description: null,
          language: "Python",
        },
        {
          id: 1,
          full_name: "Solvro/a-template",
          is_template: true,
          archived: false,
          description: "A",
          language: null,
        },
        { id: 3, full_name: "Solvro/old", is_template: true, archived: true },
        {
          id: 4,
          full_name: "Solvro/plain",
          is_template: false,
          archived: false,
        },
      ],
    }));
    expect(await listTemplateRepositories()).toEqual([
      {
        id: 1,
        fullName: "Solvro/a-template",
        description: "A",
        language: null,
      },
      {
        id: 2,
        fullName: "Solvro/b-template",
        description: null,
        language: "Python",
      },
    ]);
  });

  it("creates an empty repository with a README in the organization", async () => {
    const fake = useGithub(() => ({ status: 201, body: created }));
    expect(
      await createOrgRepository({
        name: "new",
        description: "",
        private: true,
      }),
    ).toEqual({ id: 9, fullName: "Solvro/new", htmlUrl: created.html_url });
    const [call] = fake.calls;
    expect(call.method).toBe("POST");
    expect(call.url.pathname).toBe("/orgs/Solvro/repos");
    expect(call.body).toMatchObject({
      name: "new",
      private: true,
      auto_init: true,
    });
  });

  it("generates from the template with the chosen visibility", async () => {
    const fake = useGithub(() => ({ status: 201, body: created }));
    await generateOrgRepository(
      { fullName: "Solvro/web-template" },
      { name: "new", description: "Opis", private: false },
    );
    const [call] = fake.calls;
    expect(call.url.pathname).toBe("/repos/Solvro/web-template/generate");
    expect(call.body).toMatchObject({
      owner: "Solvro",
      name: "new",
      description: "Opis",
      private: false,
      include_all_branches: false,
    });
  });

  it("answers with the created repository without reading it back", async () => {
    const fake = useGithub(() => ({ status: 201, body: created }));
    await generateOrgRepository(
      { fullName: "Solvro/web-template" },
      { name: "new", description: "", private: true },
    );
    expect(fake.calls).toHaveLength(1);
  });

  it("maps a taken name and a refusal to readable messages", async () => {
    useGithub(() => ({
      status: 422,
      body: {
        message: "Repository creation failed.",
        errors: [{ message: "name already exists on this account" }],
      },
    }));
    await expect(
      createOrgRepository({ name: "new", description: "", private: true }),
    ).rejects.toThrow(/Solvro\/new już istnieje na GitHubie/);

    useGithub(() => ({ status: 403, body: { message: "Forbidden" } }));
    await expect(
      generateOrgRepository(
        { fullName: "Solvro/t" },
        { name: "new", description: "", private: true },
      ),
    ).rejects.toThrow("GitHub odmówił");
  });

  it("tells where a name leads, following a rename", async () => {
    useGithub((url) =>
      url.pathname.endsWith("/taken")
        ? { body: { id: 1, full_name: "Solvro/taken" } }
        : url.pathname.endsWith("/old")
          ? { body: { id: 2, full_name: "Solvro/renamed" } }
          : { status: 404, body: { message: "Not Found" } },
    );
    expect(await findOrgRepository("taken")).toBe("Solvro/taken");
    expect(await findOrgRepository("old")).toBe("Solvro/renamed");
    expect(await findOrgRepository("free")).toBeNull();
  });

  describe("a failure that proves nothing", () => {
    const mayExist =
      /mogło jednak powstać \(https:\/\/github.com\/Solvro\/new\).*Nie twórz go ponownie.*Ustawienia → GitHub → Repozytoria/;

    it.each([500, 502, 504, 422])("warns after a %i", async (status) => {
      useGithub(() => ({ status, body: { message: "oops" } }));
      await expect(
        createOrgRepository({ name: "new", description: "", private: true }),
      ).rejects.toThrow(mayExist);
      await expect(
        generateOrgRepository(
          { fullName: "Solvro/t" },
          { name: "new", description: "", private: true },
        ),
      ).rejects.toThrow(mayExist);
    });

    it("warns after a dropped connection", async () => {
      useGithub(() => {
        throw new TypeError("fetch failed");
      });
      await expect(
        createOrgRepository({ name: "new", description: "", private: true }),
      ).rejects.toThrow(mayExist);
    });

    it("says it already exists when the create call itself reports it", async () => {
      useGithub(() => ({
        status: 422,
        body: { errors: [{ message: "name already exists on this account" }] },
      }));
      await expect(
        createOrgRepository({ name: "new", description: "", private: true }),
      ).rejects.toThrow(
        /Solvro\/new już istnieje na GitHubie \(https:\/\/github.com\/Solvro\/new\).*Nie twórz go ponownie/,
      );
    });

    it("does not warn when GitHub clearly refused", async () => {
      useGithub(() => ({ status: 404, body: { message: "Not Found" } }));
      await expect(
        generateOrgRepository(
          { fullName: "Solvro/t" },
          { name: "new", description: "", private: true },
        ),
      ).rejects.not.toThrow(mayExist);
    });
  });
});
