import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { GET } from "@/app/api/v1/public/team/route";
import { db } from "@/db";
import { boardSettings } from "@/db/schema/boards";
import { member, memberEmail, memberHrNote } from "@/db/schema/members";
import { project, team, teamMember } from "@/db/schema/projects";
import { roleAssignment, roleDefinition } from "@/db/schema/roles";
import { commitChange } from "@/lib/access/prepared-change";
import { loadActor } from "@/lib/actor";
import { prepareUpdateMember } from "@/lib/members/operations";
import type { PublicTeam } from "@/lib/publishing/public-team";

import { apiRequest, createTestApiKey } from "./api-helpers";
import {
  createMemberWithoutGrants,
  getAdminMemberId,
  resetMembersAndSections,
} from "./helpers";

const PERSON_KEYS = [
  "bio",
  "facebookUrl",
  "fullName",
  "githubUsername",
  "instagramUrl",
  "linkedinUrl",
  "photoUrl",
  "roles",
  "websiteUrl",
];

const SECRETS = [
  "jawny@example.com",
  "123456",
  "tajna notatka",
  "discord-nick",
  "Wydział Tajny",
];

async function roleId(scope: "section" | "project_team" | "board") {
  const role = await db.query.roleDefinition.findFirst({
    where: eq(roleDefinition.scope, scope),
  });
  if (role === undefined) {
    throw new Error("The test database was not seeded.");
  }
  return role.id;
}

async function storedConsent(memberId: string) {
  const row = await db.query.member.findFirst({
    where: eq(member.id, memberId),
  });
  return row?.showOnWebsite;
}

async function addPerson(
  fullName: string,
  values: Partial<typeof member.$inferInsert> = {},
) {
  const [created] = await db
    .insert(member)
    .values({ fullName, status: "active", showOnWebsite: true, ...values })
    .returning();
  return created.id;
}

function keys(value: object) {
  return Object.keys(value).toSorted();
}

describe("the public team endpoint", () => {
  let secret = "";
  let consenting = "";

  beforeAll(async () => {
    const sections = await resetMembersAndSections(["Backend", "Pusta"]);
    const settings = await db.query.boardSettings.findFirst();
    const boardTermId = settings?.activeBoardTermId ?? "";

    consenting = await addPerson("Jawna Osoba", {
      bio: "Opis",
      githubUsername: "jawna",
      linkedinUrl: "javascript:alert(1)",
      websiteUrl: "https://example.com",
      studentIndex: "123456",
      studyDepartment: "Wydział Tajny",
      discordHandleHint: "discord-nick",
    });
    await db.insert(memberEmail).values({
      memberId: consenting,
      email: "jawny@example.com",
      kind: "login",
    });
    await db
      .insert(memberHrNote)
      .values({ memberId: consenting, content: "tajna notatka" });
    const hidden = await addPerson("Ukryta Osoba", { showOnWebsite: false });
    const gone = await addPerson("Nieaktywna Osoba", { status: "inactive" });

    const [open, internal, done] = await db
      .insert(project)
      .values([
        { name: "Otwarty", slug: "otwarty", visibility: "public" },
        { name: "Wewnętrzny", slug: "wewnetrzny" },
        {
          name: "Zamknięty",
          slug: "zamkniety",
          visibility: "public",
          status: "completed",
        },
      ])
      .returning();
    const teams = await db
      .insert(team)
      .values(
        [open, internal, done].map(({ id }) => ({
          projectId: id,
          name: "Zespół",
        })),
      )
      .returning();
    const teamRole = await roleId("project_team");
    await db.insert(teamMember).values(
      teams.flatMap(({ id }) =>
        [consenting, hidden, gone].map((memberId) => ({
          teamId: id,
          memberId,
          roleDefinitionId: teamRole,
        })),
      ),
    );
    const sectionRole = await roleId("section");
    const boardRole = await roleId("board");
    await db.insert(roleAssignment).values(
      [consenting, hidden, gone].flatMap((memberId) => [
        {
          memberId,
          roleDefinitionId: sectionRole,
          sectionId: sections.Backend,
        },
        { memberId, roleDefinitionId: boardRole, boardTermId },
      ]),
    );

    secret = await createTestApiKey(await getAdminMemberId(), "read");
  });

  async function load(): Promise<{ raw: string; data: PublicTeam }> {
    const response = await GET(apiRequest("/public/team", { secret }));
    expect(response.status).toBe(200);
    const raw = await response.text();
    return { raw, data: (JSON.parse(raw) as { data: PublicTeam }).data };
  }

  it("refuses a request without a key", async () => {
    const response = await GET(apiRequest("/public/team"));
    expect(response.status).toBe(401);
  });

  it("publishes exactly the allow-listed keys", async () => {
    const { data } = await load();
    expect(keys(data)).toEqual(["board", "projects", "sections"]);
    expect(keys(data.board ?? {})).toEqual(["members", "term"]);
    for (const section of data.sections) {
      expect(keys(section)).toEqual(["members", "name"]);
    }
    for (const row of data.projects) {
      expect(keys(row)).toEqual(["name", "slug", "teams", "url"]);
      for (const teamRow of row.teams) {
        expect(keys(teamRow)).toEqual(["members", "name"]);
      }
    }
    const people = [
      ...(data.board?.members ?? []),
      ...data.sections.flatMap(({ members }) => members),
      ...data.projects.flatMap(({ teams }) =>
        teams.flatMap(({ members }) => members),
      ),
    ];
    expect(people.length).toBeGreaterThan(2);
    for (const person of people) {
      expect(keys(person)).toEqual(PERSON_KEYS);
    }
  });

  it("shows only consenting people who haven't left, and no private data", async () => {
    const { raw, data } = await load();

    for (const value of [...SECRETS, "Ukryta", "Nieaktywna", consenting]) {
      expect(raw).not.toContain(value);
    }
    expect(data.sections).toHaveLength(1);
    expect(data.sections[0].members).toMatchObject([
      {
        fullName: "Jawna Osoba",
        linkedinUrl: null,
        websiteUrl: "https://example.com",
      },
    ]);
    expect(data.board?.members.map(({ fullName }) => fullName)).toContain(
      "Jawna Osoba",
    );
  });

  it("lists only public, active projects", async () => {
    const { data } = await load();
    // Other test files leave their own projects behind.
    const slugs = data.projects.map(({ slug }) => slug);
    expect(slugs).toContain("otwarty");
    expect(slugs).not.toContain("wewnetrzny");
    expect(slugs).not.toContain("zamkniety");
  });

  it("lets a member withdraw and give consent, but not for someone else", async () => {
    const plain = await createMemberWithoutGrants();
    const actor = await loadActor(plain, "ui");

    await commitChange(
      await prepareUpdateMember(actor, plain, { showOnWebsite: true }),
      {},
    );
    expect(await storedConsent(plain)).toBe(true);
    // An update that doesn't mention the flag keeps it.
    await commitChange(
      await prepareUpdateMember(actor, plain, { websiteUrl: "" }),
      {},
    );
    expect(await storedConsent(plain)).toBe(true);

    await expect(
      prepareUpdateMember(actor, consenting, { showOnWebsite: false }),
    ).rejects.toMatchObject({ code: "forbidden" });
    expect(await storedConsent(consenting)).toBe(true);
  });

  it("answers with no board when no term is active", async () => {
    const before = await db.query.boardSettings.findFirst();
    await db.update(boardSettings).set({ activeBoardTermId: null });
    try {
      const { data } = await load();
      expect(data.board).toBeNull();
    } finally {
      await db
        .update(boardSettings)
        .set({ activeBoardTermId: before?.activeBoardTermId ?? null });
    }
  });
});
