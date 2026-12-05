import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createProject, updateProject } from "@/actions/projects";
import { db } from "@/db";
import { project } from "@/db/schema/projects";
import { toProjectStartDate } from "@/lib/project-dates";
import type { ProjectFormValues } from "@/lib/schemas/projects";

import { getAdminMemberId } from "./helpers";

vi.mock("@/lib/current-member", () => ({
  getCurrentMember: async () => ({ id: await getAdminMemberId() }),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(url);
  },
}));

describe("project start dates", () => {
  const today = new Date(2026, 11, 5, 12);
  const formValues = {
    name: "Projekt testowy",
    status: "active",
    visibility: "internal",
    leaderboardLimit: 5,
    leaderboardIncludeExternal: true,
    leaderboardIncludeBots: false,
    repositoryFullNames: [],
    projectRoles: [],
  } satisfies Omit<ProjectFormValues, "slug" | "startedAt">;

  beforeEach(() => {
    vi.setSystemTime(today);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    {
      slug: "chosen-start-date",
      startedAt: "2024-02-29",
      expected: new Date(2024, 1, 29),
      expectedDate: "2024-02-29",
    },
    {
      slug: "blank-start-date",
      startedAt: "",
      expected: today,
      expectedDate: "2026-12-05",
    },
    {
      slug: "omitted-start-date",
      startedAt: undefined,
      expected: today,
      expectedDate: "2026-12-05",
    },
  ])(
    "creates a project with the expected start date for $slug",
    async ({ slug, startedAt, expected, expectedDate }) => {
      await expect(
        createProject({
          ...formValues,
          slug,
          startedAt,
        }),
      ).rejects.toThrow(`/projects/${slug}`);

      const saved = await db.query.project.findFirst({
        where: eq(project.slug, slug),
        columns: { startedAt: true },
      });

      expect(saved?.startedAt).toEqual(expected);
      expect(toProjectStartDate(saved?.startedAt ?? null)).toBe(expectedDate);
    },
  );

  it("rejects an invalid start date before creating the project", async () => {
    const slug = "invalid-start-date";
    await expect(
      createProject({ ...formValues, slug, startedAt: "2023-02-29" }),
    ).rejects.toMatchObject({
      issues: [{ path: ["startedAt"], message: "Podaj poprawną datę." }],
    });

    const saved = await db.query.project.findFirst({
      where: eq(project.slug, slug),
      columns: { id: true },
    });

    expect(saved).toBeUndefined();
  });

  it.each([
    {
      slug: "activate-with-start-date",
      startedAt: "2024-02-29",
      expectedDate: "2024-02-29",
    },
    {
      slug: "activate-without-start-date",
      startedAt: "",
      expectedDate: "2026-12-05",
    },
  ])(
    "assigns the expected date when activating $slug",
    async ({ slug, startedAt, expectedDate }) => {
      const [existing] = await db
        .insert(project)
        .values({ name: formValues.name, slug, status: "suspended" })
        .returning({ id: project.id });

      await expect(
        updateProject(existing.id, { ...formValues, slug, startedAt }),
      ).rejects.toThrow(`/projects/${slug}`);

      const saved = await db.query.project.findFirst({
        where: eq(project.id, existing.id),
        columns: { startedAt: true, status: true },
      });

      expect(saved?.status).toBe("active");
      expect(toProjectStartDate(saved?.startedAt ?? null)).toBe(expectedDate);
    },
  );
});
