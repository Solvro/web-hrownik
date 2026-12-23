/* eslint-disable @typescript-eslint/require-await -- in-memory implementations of async client functions */
import type { MockedObject } from "vitest";

import type * as GithubOrg from "@/lib/integrations/github-org";
import { GithubTargetMissingError } from "@/lib/integrations/github-org";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface WorldUser {
  id: number;
  login: string;
  type: "User" | "Bot";
  name: string | null;
}

export interface WorldInvitation {
  id: number;
  userId: number | null;
  email: string | null;
  createdAt: Date;
}

export interface WorldTeam {
  id: number;
  slug: string;
  name: string;
  parentId: number | null;
}

/** A GitHub organization in memory; the mocked client functions read and change it. */
export interface FakeOrgWorld {
  org: string;
  users: Map<number, WorldUser>;
  members: Map<number, "admin" | "member">;
  invitations: WorldInvitation[];
  failedInvitations: { id: number; userId: number; reason: string }[];
  outsideCollaborators: Set<number>;
  teams: WorldTeam[];
  /** team id → user id → role (direct members only). */
  teamMembers: Map<number, Map<number, "member" | "maintainer">>;
  installation: GithubOrg.InstallationHealth;
  /** Thrown by the next write call, then dropped. */
  failNextWrite: Error[];
  /** team id → users invited to the org together with a team membership. */
  pendingTeamMembers: Map<number, Map<number, "member" | "maintainer">>;
  /** team id → repo full name → permission. */
  teamRepos: Map<number, Map<string, string>>;
  /** repo full name → user id → direct permission. */
  repoCollaborators: Map<string, Map<number, string>>;
  /** repo full name → numeric id. */
  repoIds: Map<string, number>;
  /** Everything a write call did, in order, e.g. `invite 5`. */
  writes: string[];
  /** Makes every read throw (a scan that must not publish). */
  readError: Error | null;
  nextId: number;
}

export function createWorld(org = "Solvro"): FakeOrgWorld {
  return {
    org,
    users: new Map(),
    members: new Map(),
    invitations: [],
    failedInvitations: [],
    outsideCollaborators: new Set(),
    teams: [],
    teamMembers: new Map(),
    pendingTeamMembers: new Map(),
    teamRepos: new Map(),
    repoCollaborators: new Map(),
    repoIds: new Map(),
    installation: {
      installationId: 1,
      permissions: {
        members: "write",
        administration: "write",
        contents: "read",
        issues: "read",
        pull_requests: "read",
        metadata: "read",
      },
      repositorySelection: "all",
      events: ["organization", "membership", "team", "member", "repository"],
      suspendedAt: null,
    },
    failNextWrite: [],
    writes: [],
    readError: null,
    nextId: 1000,
  };
}

export function addUser(
  world: FakeOrgWorld,
  id: number,
  login: string,
  overrides: Partial<Omit<WorldUser, "id" | "login">> = {},
): WorldUser {
  const user: WorldUser = { id, login, type: "User", name: null, ...overrides };
  world.users.set(id, user);
  return user;
}

export function addMember(
  world: FakeOrgWorld,
  id: number,
  login: string,
  role: "admin" | "member" = "member",
  overrides: Partial<Omit<WorldUser, "id" | "login">> = {},
): void {
  addUser(world, id, login, overrides);
  world.members.set(id, role);
}

export function addTeam(
  world: FakeOrgWorld,
  id: number,
  name: string,
  parentId: number | null = null,
): WorldTeam {
  const team: WorldTeam = {
    id,
    slug: name.toLowerCase().replaceAll(/\s+/g, "-"),
    name,
    parentId,
  };
  world.teams.push(team);
  world.teamMembers.set(id, new Map());
  return team;
}

export function putInTeam(
  world: FakeOrgWorld,
  teamId: number,
  userId: number,
  role: "member" | "maintainer" = "member",
) {
  world.teamMembers.get(teamId)?.set(userId, role);
}

/** The invitee accepts: they join the org and the teams they were invited to. */
export function acceptInvitation(world: FakeOrgWorld, userId: number) {
  world.invitations = world.invitations.filter(
    (invitation) => invitation.userId !== userId,
  );
  world.members.set(userId, "member");
  for (const [teamId, pending] of world.pendingTeamMembers) {
    const role = pending.get(userId);
    if (role !== undefined) {
      pending.delete(userId);
      world.teamMembers.get(teamId)?.set(userId, role);
    }
  }
}

export function invite(
  world: FakeOrgWorld,
  userId: number,
  createdAt = new Date(),
) {
  const invitation = { id: world.nextId++, userId, email: null, createdAt };
  world.invitations.push(invitation);
  return invitation;
}

function userById(world: FakeOrgWorld, id: number): WorldUser | undefined {
  return world.users.get(id);
}

function userByLogin(
  world: FakeOrgWorld,
  login: string,
): WorldUser | undefined {
  return [...world.users.values()].find(
    (user) => user.login.toLowerCase() === login.toLowerCase(),
  );
}

function teamBySlug(world: FakeOrgWorld, slug: string): WorldTeam {
  const team = world.teams.find((candidate) => candidate.slug === slug);
  if (team === undefined) {
    throw new GithubTargetMissingError("team", slug);
  }
  return team;
}

function inviteeLogin(world: FakeOrgWorld, invitation: WorldInvitation) {
  return invitation.userId === null
    ? null
    : (userById(world, invitation.userId)?.login ?? null);
}

/**
 * Wires the mocked client module to the world. Pass `vi.mocked(module)`
 * of a module mocked with `vi.fn()` replacements for these functions.
 */
export function installFakeGithubOrg(
  world: FakeOrgWorld,
  client: MockedObject<typeof GithubOrg>,
): void {
  const read =
    <T>(value: () => T) =>
    async (): Promise<T> => {
      if (world.readError !== null) {
        throw world.readError;
      }
      return value();
    };
  const write = (description: string) => {
    const error = world.failNextWrite.shift();
    if (error !== undefined) {
      throw error;
    }
    world.writes.push(description);
  };

  client.getGithubUserNames.mockImplementation(async (accounts) => {
    if (world.readError !== null) {
      throw world.readError;
    }
    return new Map(
      accounts
        .filter(({ isBot }) => !isBot)
        .map(({ externalId }) => [
          externalId,
          userById(world, Number(externalId))?.name ?? null,
        ]),
    );
  });
  client.listOrgMembers.mockImplementation(
    read(() =>
      [...world.members].map(([id, role]) => ({
        id,
        login: userById(world, id)?.login ?? `user-${String(id)}`,
        avatarUrl: `https://avatars.example/${String(id)}`,
        type: userById(world, id)?.type ?? "User",
        role,
      })),
    ),
  );
  client.listOrgInvitations.mockImplementation(
    read(() =>
      world.invitations.map((invitation) => ({
        id: invitation.id,
        inviteeLogin: inviteeLogin(world, invitation),
        email: invitation.email,
        role: "direct_member",
        createdAt: invitation.createdAt,
        expiresAt: new Date(invitation.createdAt.getTime() + 7 * DAY_MS),
      })),
    ),
  );
  client.listFailedOrgInvitations.mockImplementation(
    read(() =>
      world.failedInvitations.map((failed) => ({
        id: failed.id,
        inviteeLogin: userById(world, failed.userId)?.login ?? null,
        email: null,
        failedAt: new Date(),
        failedReason: failed.reason,
      })),
    ),
  );
  client.listOutsideCollaborators.mockImplementation(
    read(() =>
      [...world.outsideCollaborators].map((id) => ({
        id,
        login: userById(world, id)?.login ?? `user-${String(id)}`,
        avatarUrl: "",
      })),
    ),
  );
  client.listOrgTeams.mockImplementation(
    read(() =>
      world.teams.map((team) => ({
        id: team.id,
        nodeId: `node-${String(team.id)}`,
        slug: team.slug,
        name: team.name,
        privacy: "closed" as const,
        parentId: team.parentId,
      })),
    ),
  );
  client.listTeamImmediateMembers.mockImplementation(async (teams) => {
    if (world.readError !== null) {
      throw world.readError;
    }
    return new Map(
      teams.map(({ id }) => {
        const members = world.teamMembers.get(id);
        return [
          id,
          members === undefined
            ? null
            : [...members].map(([userId, role]) => ({
                userId,
                login:
                  userById(world, userId)?.login ?? `user-${String(userId)}`,
                role,
              })),
        ];
      }),
    );
  });
  client.getInstallationHealth.mockImplementation(
    read(() => world.installation),
  );
  client.getGithubUserByLogin.mockImplementation(async (login) => {
    const user = userByLogin(world, login);
    return user === undefined
      ? null
      : { id: user.id, login: user.login, avatarUrl: "" };
  });
  client.getGithubUserById.mockImplementation(async (id) => {
    const user = userById(world, id);
    return user === undefined
      ? null
      : { id: user.id, login: user.login, avatarUrl: "", type: user.type };
  });
  client.getGithubUserDetails.mockImplementation(async (login) => {
    const user = userByLogin(world, login);
    return user === undefined
      ? null
      : {
          id: user.id,
          login: user.login,
          avatarUrl: "",
          type: user.type,
          name: user.name,
          createdAt: new Date("2020-01-01T00:00:00Z"),
        };
  });
  client.getOrgMembershipDetails.mockImplementation(async (login) => {
    const user = userByLogin(world, login);
    if (user === undefined) {
      return null;
    }
    const role = world.members.get(user.id);
    if (role !== undefined) {
      return { state: "active" as const, role };
    }
    return world.invitations.some(({ userId }) => userId === user.id)
      ? { state: "pending" as const, role: "member" as const }
      : null;
  });
  client.getTeamMembership.mockImplementation(async (slug, login) => {
    const team = teamBySlug(world, slug);
    const user = userByLogin(world, login);
    const role =
      user === undefined
        ? undefined
        : world.teamMembers.get(team.id)?.get(user.id);
    if (role !== undefined) {
      return { state: "active" as const, role };
    }
    const pending =
      user === undefined
        ? undefined
        : world.pendingTeamMembers.get(team.id)?.get(user.id);
    return pending === undefined
      ? null
      : { state: "pending" as const, role: pending };
  });

  client.listTeamRepos.mockImplementation(async (slug) => {
    const found = teamBySlug(world, slug);
    return [...(world.teamRepos.get(found.id) ?? [])].map(
      ([fullName, permission]) => ({
        id: world.repoIds.get(fullName) ?? 0,
        fullName,
        permission: permission as
          "pull" | "triage" | "push" | "maintain" | "admin",
      }),
    );
  });
  client.getRepoById.mockImplementation(async (id) => {
    const entry = [...world.repoIds.entries()].find(
      ([, repoId]) => repoId === id,
    );
    return entry === undefined
      ? null
      : { id, fullName: entry[0], archived: false };
  });
  client.listRepoDirectCollaborators.mockImplementation(async (owner, repo) =>
    [...(world.repoCollaborators.get(`${owner}/${repo}`) ?? [])].map(
      ([userId, permission]) => ({
        id: userId,
        login: userById(world, userId)?.login ?? `user-${String(userId)}`,
        permission: permission as
          "pull" | "triage" | "push" | "maintain" | "admin",
      }),
    ),
  );
  client.setTeamRepoPermission.mockImplementation(
    async (slug, owner, repo, permission) => {
      write(`teamrepo ${slug} ${owner}/${repo} ${permission}`);
      const found = teamBySlug(world, slug);
      const repos = world.teamRepos.get(found.id) ?? new Map<string, string>();
      repos.set(`${owner}/${repo}`, permission);
      world.teamRepos.set(found.id, repos);
    },
  );
  client.removeTeamRepo.mockImplementation(async (slug, owner, repo) => {
    write(`unteamrepo ${slug} ${owner}/${repo}`);
    const found = teamBySlug(world, slug);
    return {
      alreadyDone:
        world.teamRepos.get(found.id)?.delete(`${owner}/${repo}`) !== true,
    };
  });
  client.removeRepoCollaborator.mockImplementation(
    async (owner, repo, login) => {
      write(`uncollab ${owner}/${repo} ${login}`);
      const user = userByLogin(world, login);
      return {
        alreadyDone:
          user === undefined ||
          world.repoCollaborators.get(`${owner}/${repo}`)?.delete(user.id) !==
            true,
      };
    },
  );

  client.inviteToOrg.mockImplementation(async (userId) => {
    write(`invite ${String(userId)}`);
    if (
      world.members.has(userId) ||
      world.invitations.some((invitation) => invitation.userId === userId)
    ) {
      return { alreadyDone: true };
    }
    const invitation = invite(world, userId);
    return {
      alreadyDone: false,
      invitationId: invitation.id,
      createdAt: invitation.createdAt,
    };
  });
  client.cancelOrgInvitation.mockImplementation(async (invitationId) => {
    write(`cancel ${String(invitationId)}`);
    const before = world.invitations.length;
    world.invitations = world.invitations.filter(
      ({ id }) => id !== invitationId,
    );
    return { alreadyDone: world.invitations.length === before };
  });
  client.removeOrgMember.mockImplementation(async (login) => {
    write(`remove ${login}`);
    const user = userByLogin(world, login);
    if (user === undefined) {
      return { alreadyDone: true };
    }
    const wasThere =
      world.members.delete(user.id) ||
      world.invitations.some(({ userId }) => userId === user.id);
    world.invitations = world.invitations.filter(
      ({ userId }) => userId !== user.id,
    );
    for (const members of [
      ...world.teamMembers.values(),
      ...world.pendingTeamMembers.values(),
    ]) {
      members.delete(user.id);
    }
    return { alreadyDone: !wasThere };
  });
  client.setTeamMembership.mockImplementation(async (slug, login, role) => {
    write(`team ${slug} ${login} ${role}`);
    const team = teamBySlug(world, slug);
    const user = userByLogin(world, login);
    if (user === undefined) {
      throw new GithubTargetMissingError("user", login);
    }
    if (world.members.has(user.id)) {
      world.teamMembers.get(team.id)?.set(user.id, role);
      return { state: "active" as const };
    }
    if (!world.invitations.some(({ userId }) => userId === user.id)) {
      invite(world, user.id);
    }
    const pending =
      world.pendingTeamMembers.get(team.id) ??
      new Map<number, "member" | "maintainer">();
    pending.set(user.id, role);
    world.pendingTeamMembers.set(team.id, pending);
    return { state: "pending" as const };
  });
  client.removeTeamMembership.mockImplementation(async (slug, login) => {
    write(`unteam ${slug} ${login}`);
    const team = teamBySlug(world, slug);
    const user = userByLogin(world, login);
    const removed =
      user !== undefined &&
      world.teamMembers.get(team.id)?.delete(user.id) === true;
    return { alreadyDone: !removed };
  });
}
