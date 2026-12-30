import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { GET as getBoard } from "@/app/api/v1/boards/[id]/route";
import { GET as getBoards } from "@/app/api/v1/boards/route";
import { GET as getMember } from "@/app/api/v1/members/[id]/route";
import { GET as getMembers } from "@/app/api/v1/members/route";
import { GET as getProjects } from "@/app/api/v1/projects/route";
import { GET as getSections } from "@/app/api/v1/sections/route";
import { db } from "@/db";
import { apiKey } from "@/db/schema/api-keys";
import { boardTerm } from "@/db/schema/boards";
import {
  githubActivityEvent,
  projectRepository,
  teamRepository,
} from "@/db/schema/github";
import { member } from "@/db/schema/members";
import { project, team, teamMember } from "@/db/schema/projects";
import { roleAssignment, roleDefinition } from "@/db/schema/roles";
import { memberSection, section } from "@/db/schema/sections";
import { generateApiKeySecret, hashApiKeySecret } from "@/lib/api-keys";

type Row = Record<string, unknown>;

const sorted = (value: unknown) => Object.keys(value as Row).toSorted();
const row = (value: unknown) => value as Row;
const rows = (value: unknown) => value as Row[];
const withKeys = (keys: string[], ...extra: string[]) =>
  [...keys, ...extra].toSorted();

const memberKeys = [
  "bio",
  "createdAt",
  "facebookUrl",
  "fullName",
  "githubUsername",
  "id",
  "instagramUrl",
  "linkedinUrl",
  "parentId",
  "photoUrl",
  "status",
  "studyDepartment",
  "studyField",
  "studyYear",
  "updatedAt",
  "userId",
  "websiteUrl",
];
const projectKeys = [
  "createdAt",
  "driveFolderUrl",
  "endedAt",
  "id",
  "name",
  "productionUrl",
  "projectCardDriveUrl",
  "reportDriveUrl",
  "slug",
  "startedAt",
  "status",
  "updatedAt",
  "visibility",
];
const sectionKeys = ["description", "id", "name"];
const boardKeys = [
  "createdAt",
  "description",
  "endsAt",
  "id",
  "name",
  "startsAt",
  "updatedAt",
];
const roleDefinitionKeys = ["id", "name", "scope"];
const roleAssignmentKeys = [
  "boardTermId",
  "endedAt",
  "id",
  "memberId",
  "projectId",
  "roleDefinitionId",
  "sectionId",
  "startedAt",
];
const repositoryKeys = [
  "addedAt",
  "githubRepoFullName",
  "githubRepoId",
  "githubStatus",
  "id",
  "projectId",
];

const ids = {
  member: "api-test-member",
  child: "api-test-child",
  project: "api-test-project",
  team: "api-test-team",
  section: "api-test-section",
  board: "api-test-board",
  repo: "api-test-repo",
};
let secret = "";
let keyId = "";
const roleIds: string[] = [];

function request(path: string, withKey = true) {
  return new Request(`http://localhost/api/v1/${path}`, {
    headers: withKey ? { authorization: `Bearer ${secret}` } : {},
  });
}

async function json(response: Response) {
  return (await response.json()) as Row;
}

describe("public read API", () => {
  beforeAll(async () => {
    secret = generateApiKeySecret();
    const [key] = await db
      .insert(apiKey)
      .values({
        name: "api test",
        keyHash: hashApiKeySecret(secret),
        keyPrefix: secret.slice(0, 6),
      })
      .returning();
    keyId = key.id;

    await db.insert(member).values([
      {
        id: ids.member,
        fullName: "Anna Testowa",
        studentIndex: "123456",
        discordHandleHint: "anna#1",
      },
      { id: ids.child, fullName: "Bartek Testowy", parentId: ids.member },
    ]);
    await db.insert(section).values({ id: ids.section, name: "Sekcja API" });
    await db.insert(boardTerm).values({ id: ids.board, name: "Kadencja API" });
    await db.insert(project).values({
      id: ids.project,
      name: "Projekt API",
      slug: "projekt-api",
      leaderboardLimit: 7,
    });
    await db.insert(team).values({
      id: ids.team,
      projectId: ids.project,
      name: "Zespół API",
    });
    const roles = await db
      .insert(roleDefinition)
      .values([
        { scope: "project", name: "api-test-project-role" },
        { scope: "project_team", name: "api-test-team-role" },
        { scope: "section", name: "api-test-section-role" },
        { scope: "board", name: "api-test-board-role" },
      ])
      .returning();
    roleIds.push(...roles.map((role) => role.id));
    const byName = Object.fromEntries(
      roles.map((role) => [role.name, role.id]),
    );
    await db.insert(memberSection).values({
      memberId: ids.member,
      sectionId: ids.section,
    });
    await db.insert(roleAssignment).values([
      {
        memberId: ids.member,
        roleDefinitionId: byName["api-test-project-role"],
        projectId: ids.project,
      },
      {
        memberId: ids.member,
        roleDefinitionId: byName["api-test-section-role"],
        sectionId: ids.section,
      },
      {
        memberId: ids.member,
        roleDefinitionId: byName["api-test-board-role"],
        boardTermId: ids.board,
      },
    ]);
    await db.insert(teamMember).values({
      teamId: ids.team,
      memberId: ids.member,
      roleDefinitionId: byName["api-test-team-role"],
    });
    await db.insert(projectRepository).values({
      id: ids.repo,
      projectId: ids.project,
      githubRepoFullName: "Solvro/api-test",
      githubRepoId: "987654321",
    });
    await db
      .insert(teamRepository)
      .values({ teamId: ids.team, projectRepositoryId: ids.repo });
    await db.insert(githubActivityEvent).values({
      projectRepositoryId: ids.repo,
      projectId: ids.project,
      memberId: ids.member,
      githubLogin: "anna",
      authorEmail: "anna@example.com",
      authorName: "Anna",
      type: "commit",
      externalId: "abc",
      occurredAt: new Date(),
      url: "https://github.com/Solvro/api-test/commit/abc",
      title: "test",
    });
  });

  afterAll(async () => {
    await db.delete(project).where(eq(project.id, ids.project));
    await db.delete(member).where(inArray(member.id, [ids.child, ids.member]));
    await db.delete(section).where(eq(section.id, ids.section));
    await db.delete(boardTerm).where(eq(boardTerm.id, ids.board));
    await db.delete(roleDefinition).where(inArray(roleDefinition.id, roleIds));
    await db.delete(apiKey).where(eq(apiKey.id, keyId));
  });

  it("requires an API key", async () => {
    const response = await getMembers(request("members", false));
    expect(response.status).toBe(401);
  });

  it("returns exactly the public member columns with every include", async () => {
    const include =
      "parent,children,roleAssignments.roleDefinition,roleAssignments.section,roleAssignments.project,teamMemberships.roleDefinition,teamMemberships.team";
    const response = await getMember(
      request(`members/${ids.member}?include=${include}`),
      { params: Promise.resolve({ id: ids.member }) },
    );
    expect(response.status).toBe(200);
    const body = await json(response);
    const item = row(body.data ?? body);
    expect(sorted(item)).toEqual(
      withKeys(
        memberKeys,
        "children",
        "parent",
        "roleAssignments",
        "teamMemberships",
      ),
    );
    expect(sorted(rows(item.children)[0])).toEqual(memberKeys.toSorted());
    const assignments = rows(item.roleAssignments);
    expect(assignments).toHaveLength(3);
    for (const assignment of assignments) {
      expect(sorted(assignment)).toEqual(
        withKeys(roleAssignmentKeys, "project", "roleDefinition", "section"),
      );
      expect(sorted(assignment.roleDefinition)).toEqual(
        roleDefinitionKeys.toSorted(),
      );
    }
    const projectAssignment = assignments.find(
      (assignment) => assignment.project !== null,
    );
    expect(sorted(projectAssignment?.project)).toEqual(projectKeys.toSorted());
    const sectionAssignment = assignments.find(
      (assignment) => assignment.section !== null,
    );
    expect(sorted(sectionAssignment?.section)).toEqual(sectionKeys.toSorted());
    const membership = rows(item.teamMemberships)[0];
    expect(sorted(membership.team)).toEqual(["id", "name", "projectId"]);
    expect(sorted(membership.roleDefinition)).toEqual(
      roleDefinitionKeys.toSorted(),
    );
  });

  it("returns exactly the public project columns with every include", async () => {
    const include =
      "repositories,roleAssignments.member,roleAssignments.roleDefinition,teams.members.member,teams.repositories.projectRepository,activityEvents.member,activityEvents.projectRepository";
    const response = await getProjects(
      request(`projects?include=${include}&q=Projekt API`),
    );
    expect(response.status).toBe(200);
    const listBody = await json(response);
    const item = rows(listBody.data).find((entry) => entry.id === ids.project);
    expect(sorted(item)).toEqual(
      withKeys(
        projectKeys,
        "activityEvents",
        "repositories",
        "roleAssignments",
        "teams",
      ),
    );
    expect(sorted(rows(item?.repositories)[0])).toEqual(
      repositoryKeys.toSorted(),
    );
    const event = rows(item?.activityEvents)[0];
    expect(sorted(event)).toEqual(
      [
        "externalId",
        "githubLogin",
        "id",
        "member",
        "memberId",
        "occurredAt",
        "projectId",
        "projectRepository",
        "projectRepositoryId",
        "title",
        "type",
        "url",
      ].toSorted(),
    );
    expect(sorted(event.member)).toEqual(memberKeys.toSorted());
    expect(sorted(event.projectRepository)).toEqual(repositoryKeys.toSorted());
    const projectTeam = rows(item?.teams)[0];
    expect(sorted(projectTeam)).toEqual(
      ["id", "members", "name", "projectId", "repositories"].toSorted(),
    );
    const teamMembership = rows(projectTeam.members)[0];
    expect(sorted(teamMembership)).toEqual(
      [
        "id",
        "joinedAt",
        "leftAt",
        "member",
        "memberId",
        "roleDefinitionId",
        "teamId",
      ].toSorted(),
    );
    expect(sorted(teamMembership.member)).toEqual(memberKeys.toSorted());
    expect(sorted(rows(projectTeam.repositories)[0])).toEqual(
      ["id", "projectRepository", "projectRepositoryId", "teamId"].toSorted(),
    );
  });

  it("returns exactly the public section and board columns", async () => {
    const sections = await json(
      await getSections(
        request("sections?include=members.member,roleAssignments.member"),
      ),
    );
    const sectionItem = rows(sections.data).find(
      (entry) => entry.id === ids.section,
    );
    expect(sorted(sectionItem)).toEqual(
      withKeys(sectionKeys, "members", "roleAssignments"),
    );
    const sectionMember = rows(sectionItem?.members)[0];
    expect(sorted(sectionMember)).toEqual(
      [
        "id",
        "joinedAt",
        "leftAt",
        "member",
        "memberId",
        "sectionId",
      ].toSorted(),
    );
    expect(sorted(sectionMember.member)).toEqual(memberKeys.toSorted());

    const boards = await json(
      await getBoards(
        request(
          "boards?include=roleAssignments.member,roleAssignments.roleDefinition,roleAssignments.section,roleAssignments.project",
        ),
      ),
    );
    const boardItem = rows(boards.data).find((entry) => entry.id === ids.board);
    expect(sorted(boardItem)).toEqual(withKeys(boardKeys, "roleAssignments"));
    const assignment = rows(boardItem?.roleAssignments)[0];
    expect(sorted(assignment.member)).toEqual(memberKeys.toSorted());
    expect(sorted(assignment.roleDefinition)).toEqual(
      roleDefinitionKeys.toSorted(),
    );

    const single = await json(
      await getBoard(request(`boards/${ids.board}`), {
        params: Promise.resolve({ id: ids.board }),
      }),
    );
    expect(sorted(single.data ?? single)).toEqual(boardKeys.toSorted());
  });

  it("does not filter, sort or search by private columns", async () => {
    const filtered = await json(
      await getMembers(request("members?studentIndex=123456&pageSize=100")),
    );
    // An unknown filter is ignored instead of narrowing the list.
    expect(rows(filtered.data).map((entry) => entry.id)).toContain(ids.child);

    const searched = await json(await getMembers(request("members?q=123456")));
    expect(searched.data).toEqual([]);

    const bySecret = await getMembers(request("members?sort=studentIndex"));
    expect(bySecret.status).toBe(400);
    const bySetting = await getProjects(
      request("projects?sort=leaderboardLimit"),
    );
    expect(bySetting.status).toBe(400);
  });

  it.each([
    "members?include=emails",
    "members?include=hrNote",
    "members?include=externalAccounts",
    "members?include=__proto__",
    "members?include=constructor",
    "members?include=roleAssignments.__proto__",
    "members?include=parent.emails",
  ])("answers 400 to %s", async (path) => {
    const response = await getMembers(request(path));
    expect(response.status).toBe(400);
  });
});
