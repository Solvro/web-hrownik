import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createKnowledgeArticle } from "@/actions/knowledge";
import { db } from "@/db";
import { knowledgeArticle, knowledgeTag } from "@/db/schema/knowledge";
import { member } from "@/db/schema/members";
import { project, team, teamMember } from "@/db/schema/projects";
import { roleDefinition } from "@/db/schema/roles";
import { loadActor } from "@/lib/actor";
import type { Actor } from "@/lib/actor";
import { canManageArticle } from "@/lib/knowledge/access";
import {
  createArticle,
  deleteArticle,
  updateArticle,
} from "@/lib/knowledge/operations";
import {
  getArticle,
  listArticleProjects,
  listArticles,
  listProjectArticles,
  listTags,
} from "@/lib/knowledge/queries";
import { STALE_FORM_MESSAGE } from "@/lib/roles/messages";
import { KNOWLEDGE_VISIBILITIES } from "@/lib/schemas/knowledge";
import type { KnowledgeArticleValues } from "@/lib/schemas/knowledge";

import {
  createMemberWithoutGrants,
  createProjectLeader,
  getAdminMemberId,
  resetMembersAndSections,
} from "./helpers";

const current = vi.hoisted(() => ({ id: "" }));
vi.mock("@/lib/current-member", () => ({
  getCurrentMember: async () => ({ id: await Promise.resolve(current.id) }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const PEOPLE = [
  "board",
  "lead",
  "teamLead",
  "otherLead",
  "teamMember",
  "formerTeamMember",
  "other",
] as const;
type Person = (typeof PEOPLE)[number];

let ids: Record<Person, string>;
let projectId: string;
let otherProjectId: string;

const actorOf = async (person: Person): Promise<Actor> =>
  loadActor(ids[person], "ui");

const values = (
  overrides: Partial<KnowledgeArticleValues> = {},
): KnowledgeArticleValues => ({
  title: "Onboarding",
  content: "Jak zacząć.",
  visibility: "all_members",
  projectId: "",
  tags: "",
  ...overrides,
});

async function create(overrides: Partial<KnowledgeArticleValues> = {}) {
  return createArticle(await actorOf("board"), values(overrides));
}

async function loadedUpdatedAt(id: string): Promise<string> {
  const [row] = await db
    .select({ updatedAt: knowledgeArticle.updatedAt })
    .from(knowledgeArticle)
    .where(eq(knowledgeArticle.id, id));
  return row.updatedAt.toISOString();
}

async function titlesFor(person: Person, query = ""): Promise<string[]> {
  const { articles } = await listArticles(await actorOf(person), {
    query,
    pageSize: 100,
  });
  return articles.map(({ title }) => title).toSorted();
}

describe("knowledge base", () => {
  beforeAll(async () => {
    await resetMembersAndSections();
    await db.delete(project);
    const [first, second] = await db
      .insert(project)
      .values([
        { name: "Alfa", slug: "alfa" },
        { name: "Beta", slug: "beta" },
      ])
      .returning();
    projectId = first.id;
    otherProjectId = second.id;
    const [teamRow] = await db
      .insert(team)
      .values({ projectId, name: "Web" })
      .returning();
    const roles = await db.query.roleDefinition.findMany({
      where: eq(roleDefinition.scope, "project_team"),
    });
    const roleId = (name: string) =>
      roles.find((role) => role.name === name)?.id ?? "";

    ids = {
      board: await getAdminMemberId(),
      lead: await createProjectLeader(projectId, "Właścicielka"),
      otherLead: await createProjectLeader(otherProjectId, "Inny Lider"),
      teamLead: await createMemberWithoutGrants(),
      teamMember: await createMemberWithoutGrants(),
      formerTeamMember: await createMemberWithoutGrants(),
      other: await createMemberWithoutGrants(),
    };
    await db.insert(teamMember).values([
      {
        teamId: teamRow.id,
        memberId: ids.teamLead,
        roleDefinitionId: roleId("Tech Lead"),
      },
      {
        teamId: teamRow.id,
        memberId: ids.teamMember,
        roleDefinitionId: roleId("programista"),
      },
      {
        teamId: teamRow.id,
        memberId: ids.formerTeamMember,
        roleDefinitionId: roleId("programista"),
        leftAt: new Date(),
      },
    ]);
  });

  beforeEach(async () => {
    await db.delete(knowledgeArticle);
    await db.delete(knowledgeTag);
  });

  describe("who reads an article", () => {
    const readers: Record<(typeof KNOWLEDGE_VISIBILITIES)[number], Person[]> = {
      all_members: [...PEOPLE],
      board: ["board"],
      project_leads: ["board", "lead", "teamLead", "otherLead"],
      project: ["board", "lead", "teamLead", "teamMember"],
    };

    const matrix = KNOWLEDGE_VISIBILITIES.flatMap((visibility) =>
      PEOPLE.map((person) => ({
        visibility,
        person,
        found: readers[visibility].includes(person) ? 1 : 0,
      })),
    );

    it.each(matrix)(
      "$visibility for $person: $found article everywhere",
      async ({ visibility, person, found }) => {
        const { slug } = await create({
          title: "Tajne hasło",
          content: "Zawartość z sekretem",
          visibility,
          projectId,
          tags: "poufne",
        });
        const actor = await actorOf(person);
        const searches = await Promise.all(
          [
            {},
            { query: "haslo" },
            { query: "sekretem" },
            { tag: "poufne" },
            { projectId },
          ].map(async (filters) =>
            listArticles(actor, { ...filters, pageSize: 10 }),
          ),
        );
        const article = await getArticle(actor, slug);
        const tags = await listTags(actor);
        const projects = await listArticleProjects(actor);
        const onProjectPage = await listProjectArticles(actor, projectId);

        expect([
          article === null ? 0 : 1,
          ...searches.flatMap(({ total, articles }) => [
            total,
            articles.length,
          ]),
          tags.length,
          projects.length,
          onProjectPage.length,
        ]).toEqual(Array.from({ length: 14 }, () => found));
      },
    );

    it("counts holders of a project role as part of the project", async () => {
      await create({ visibility: "project", projectId: otherProjectId });
      expect(await titlesFor("otherLead")).toEqual(["Onboarding"]);
      expect(await titlesFor("teamMember")).toEqual([]);
    });
  });

  describe("what project leaders may change", () => {
    it.each(["project", "project_leads", "all_members"] as const)(
      "lets them publish %s articles of their project",
      async (visibility) => {
        for (const person of ["lead", "teamLead"] as const) {
          const actor = await actorOf(person);
          const created = await createArticle(
            actor,
            values({ visibility, projectId }),
          );
          await updateArticle(
            actor,
            created.id,
            values({
              visibility,
              projectId,
              title: "Po zmianie",
              loadedUpdatedAt: await loadedUpdatedAt(created.id),
            }),
          );
          await deleteArticle(actor, created.id);
        }
        expect(await db.$count(knowledgeArticle)).toBe(0);
      },
    );

    it.each([
      ["a board-only article", () => ({ visibility: "board", projectId })],
      ["an article without a project", () => ({ projectId: "" })],
      ["another project's article", () => ({ projectId: otherProjectId })],
    ] as const)("refuses creating or moving to %s", async (_, placement) => {
      const actor = await actorOf("lead");
      const target = values(placement());
      await expect(createArticle(actor, target)).rejects.toMatchObject({
        code: "forbidden",
      });
      const own = await create({ projectId });
      await expect(
        updateArticle(actor, own.id, {
          ...target,
          loadedUpdatedAt: await loadedUpdatedAt(own.id),
        }),
      ).rejects.toMatchObject({ code: "forbidden" });
    });

    it("refuses changes to readable articles outside their projects", async () => {
      const actor = await actorOf("otherLead");
      const article = await create({ projectId });
      await expect(
        updateArticle(actor, article.id, values({ projectId: otherProjectId })),
      ).rejects.toMatchObject({ code: "forbidden" });
      await expect(deleteArticle(actor, article.id)).rejects.toMatchObject({
        code: "forbidden",
      });
    });

    it("reports a hidden article as missing", async () => {
      const article = await create({ visibility: "board", projectId });
      for (const person of ["lead", "other"] as const) {
        const actor = await actorOf(person);
        await expect(
          updateArticle(actor, article.id, values({ projectId })),
        ).rejects.toMatchObject({ code: "not_found" });
        await expect(deleteArticle(actor, article.id)).rejects.toMatchObject({
          code: "not_found",
        });
      }
      expect(
        canManageArticle(await actorOf("lead"), {
          projectId,
          visibility: "board",
        }),
      ).toBe(false);
    });

    it("refuses members without a leading role, also through the action", async () => {
      await expect(
        createArticle(await actorOf("teamMember"), values({ projectId })),
      ).rejects.toMatchObject({ code: "forbidden" });
      current.id = ids.other;
      await expect(createKnowledgeArticle(values())).rejects.toMatchObject({
        code: "forbidden",
      });
      expect(await db.$count(knowledgeArticle)).toBe(0);
    });
  });

  describe("saving", () => {
    it("refuses a form opened before someone else's save", async () => {
      const actor = await actorOf("board");
      const article = await create();
      const opened = await loadedUpdatedAt(article.id);
      await updateArticle(
        actor,
        article.id,
        values({ content: "Pierwszy", loadedUpdatedAt: opened }),
      );
      await expect(
        updateArticle(
          actor,
          article.id,
          values({ content: "Drugi", loadedUpdatedAt: opened }),
        ),
      ).rejects.toThrow(STALE_FORM_MESSAGE);
      await expect(getArticle(actor, article.slug)).resolves.toMatchObject({
        content: "Pierwszy",
      });
    });

    it("keeps the address when the title changes and records the editor", async () => {
      const article = await create({ title: "Zażółć gęślą jaźń!" });
      expect(article.slug).toMatch(/^zazolc-gesla-jazn-[0-9a-f]{6}$/);
      const editor = await actorOf("lead");
      const own = await create({ projectId });
      await updateArticle(
        editor,
        own.id,
        values({
          projectId,
          title: "Nowy tytuł",
          loadedUpdatedAt: await loadedUpdatedAt(own.id),
        }),
      );
      await expect(getArticle(editor, own.slug)).resolves.toMatchObject({
        title: "Nowy tytuł",
        editorName: "Właścicielka",
      });
    });

    it("gives equal titles different addresses, retrying a taken one", async () => {
      const actor = await actorOf("board");
      const suffixes = ["aaaaaa", "aaaaaa", "bbbbbb"];
      const next = () => suffixes.shift() ?? "";
      const first = await createArticle(actor, values(), next);
      const second = await createArticle(actor, values(), next);
      expect([first.slug, second.slug]).toEqual([
        "onboarding-aaaaaa",
        "onboarding-bbbbbb",
      ]);
    });

    it("reuses tags by their normalized form and drops unused ones", async () => {
      const actor = await actorOf("board");
      await create({ tags: "Zarząd, zarzad,  Finanse " });
      const second = await create({ tags: "ZARZĄD" });
      expect(await listTags(actor)).toEqual([
        { slug: "finanse", name: "Finanse" },
        { slug: "zarzad", name: "Zarząd" },
      ]);
      await updateArticle(
        actor,
        second.id,
        values({ loadedUpdatedAt: await loadedUpdatedAt(second.id) }),
      );
      const { articles } = await listArticles(actor, {
        tag: "finanse",
        pageSize: 10,
      });
      await deleteArticle(actor, articles[0].id);
      expect(await db.$count(knowledgeTag)).toBe(0);
    });

    it("searches without case and accents, treating wildcards literally", async () => {
      await create({ title: "Łódź", content: "ŚWIĘTO 100% obecności" });
      await create({ title: "Inne", content: "nic" });
      expect(await titlesFor("other", "lodz swieto")).toEqual(["Łódź"]);
      expect(await titlesFor("other", "ŁÓDŹ")).toEqual(["Łódź"]);
      expect(await titlesFor("other", "100%")).toEqual(["Łódź"]);
      expect(await titlesFor("other", "%")).toEqual(["Łódź"]);
      expect(await titlesFor("other", "_")).toEqual([]);
    });

    it("paginates and clamps the page", async () => {
      for (const title of ["B", "C", "A"]) {
        await create({ title: `Tytuł ${title}` });
      }
      const result = await listArticles(await actorOf("other"), {
        sort: "title",
        page: 9,
        pageSize: 2,
      });
      expect(result).toMatchObject({ total: 3, page: 2, pageCount: 2 });
      expect(result.articles.map(({ title }) => title)).toEqual(["Tytuł C"]);
    });

    it("keeps articles of a deleted author and drops a deleted project's", async () => {
      const [author] = await db
        .insert(member)
        .values({ fullName: "Znika", status: "active" })
        .returning();
      const [temporary] = await db
        .insert(project)
        .values({ name: "Gamma", slug: "gamma" })
        .returning();
      const kept = await create();
      await db
        .update(knowledgeArticle)
        .set({ authorMemberId: author.id, lastEditorMemberId: author.id });
      await create({ visibility: "project", projectId: temporary.id });

      await db.delete(member).where(eq(member.id, author.id));
      await db.delete(project).where(eq(project.id, temporary.id));

      const actor = await actorOf("board");
      await expect(getArticle(actor, kept.slug)).resolves.toMatchObject({
        authorName: null,
        editorName: null,
      });
      expect(await db.$count(knowledgeArticle)).toBe(1);
    });
  });
});
