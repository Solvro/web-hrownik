import { and, eq, inArray } from "drizzle-orm";
import { createHash } from "node:crypto";

import { db } from "@/db";
import { projectRepository } from "@/db/schema/github";
import { project, team } from "@/db/schema/projects";
import { recordAccessEvent } from "@/lib/access/audit";
import type { Actor } from "@/lib/actor";
import { assertActorCan } from "@/lib/actor";
import {
  clearOrgReposCache,
  getGithubOrgName,
  isGithubConfigured,
} from "@/lib/integrations/github";
import {
  createOrgRepository,
  findOrgRepository,
  generateOrgRepository,
  listTemplateRepositories,
} from "@/lib/integrations/github-create-repo";
import { OperationError } from "@/lib/operation-error";
import {
  REPOSITORY_NAME_TAKEN_MESSAGE,
  newRepositorySchema,
  repositoryRenamedMessage,
} from "@/lib/schemas/repositories";
import type { NewRepositoryVisibility } from "@/lib/schemas/repositories";

export const CREATE_REPOSITORY_DENIED_MESSAGE =
  "Repozytorium na GitHubie może utworzyć tylko zarząd.";
export const STALE_REPOSITORY_PLAN_MESSAGE =
  "Plan się zmienił od czasu podglądu (na przykład szablon zniknął z GitHuba). Sprawdź go jeszcze raz.";

/** Exactly what will be created; the person confirms this, not the form. */
export interface NewRepositoryPlan {
  fullName: string;
  name: string;
  description: string;
  visibility: NewRepositoryVisibility;
  template: { id: number; fullName: string } | null;
  teams: { teamId: string; teamName: string; permission: string }[];
  /** Covers everything above; sent back when confirming. */
  fingerprint: string;
}

function assertCanCreate(actor: Actor) {
  assertActorCan(actor, "projects", "write", CREATE_REPOSITORY_DENIED_MESSAGE);
  if (!isGithubConfigured()) {
    throw new OperationError(
      "conflict",
      "Integracja z GitHubem nie jest skonfigurowana.",
    );
  }
}

/**
 * Validates the choices again on the server and resolves them against GitHub
 * (name free, template still a template). Changes nothing.
 */
export async function planNewRepository(
  actor: Actor,
  projectId: string | null,
  input: unknown,
): Promise<NewRepositoryPlan> {
  assertCanCreate(actor);
  const parsed = newRepositorySchema.safeParse(input);
  if (!parsed.success) {
    const [issue] = parsed.error.issues;
    throw new OperationError(
      "invalid",
      issue.message,
      issue.path.length === 0 ? undefined : String(issue.path[0]),
    );
  }
  const values = parsed.data;
  const org = getGithubOrgName() ?? "";

  // Before anything is asked of GitHub.
  if (projectId !== null) {
    const [found] = await db
      .select({ id: project.id })
      .from(project)
      .where(eq(project.id, projectId))
      .limit(1);
    if ((found as typeof found | undefined) === undefined) {
      throw new OperationError("not_found", "Nie znaleziono projektu.");
    }
  }

  const current = await findOrgRepository(values.name);
  if (current !== null) {
    throw new OperationError(
      "conflict",
      current.toLowerCase() === `${org}/${values.name}`.toLowerCase()
        ? REPOSITORY_NAME_TAKEN_MESSAGE
        : repositoryRenamedMessage(values.name, current),
      "name",
    );
  }

  let template: NewRepositoryPlan["template"] = null;
  if (values.templateId !== "") {
    const available = await listTemplateRepositories();
    const found = available.find(
      (candidate) => String(candidate.id) === values.templateId,
    );
    if (found === undefined) {
      throw new OperationError(
        "not_found",
        "Ten szablon nie jest już dostępny na GitHubie. Wybierz inny.",
        "templateId",
      );
    }
    template = { id: found.id, fullName: found.fullName };
  }

  const teamIds = values.teams.map((entry) => entry.teamId);
  if (new Set(teamIds).size !== teamIds.length) {
    throw new OperationError("invalid", "Ten sam zespół wybrano dwa razy.");
  }
  let teams: NewRepositoryPlan["teams"] = [];
  if (teamIds.length > 0) {
    if (projectId === null) {
      throw new OperationError(
        "invalid",
        "Zespoły można wybrać dopiero w istniejącym projekcie.",
      );
    }
    const rows = await db
      .select({ id: team.id, name: team.name })
      .from(team)
      .where(and(eq(team.projectId, projectId), inArray(team.id, teamIds)));
    if (rows.length !== teamIds.length) {
      throw new OperationError(
        "invalid",
        "Wybrany zespół nie należy do tego projektu.",
      );
    }
    const names = new Map(rows.map((row) => [row.id, row.name]));
    teams = values.teams.map((entry) => ({
      teamId: entry.teamId,
      teamName: names.get(entry.teamId) ?? "",
      permission: entry.permission,
    }));
  }

  const plan = {
    fullName: `${org}/${values.name}`,
    name: values.name,
    description: values.description,
    visibility: values.visibility,
    template,
    teams: teams.toSorted((a, b) => a.teamId.localeCompare(b.teamId)),
  };
  const fingerprint = createHash("sha256")
    .update(JSON.stringify(plan))
    .digest("hex");
  return { ...plan, fingerprint };
}

/** Repositories being created by this process, so a second click can't race the first. */
const inFlight = new Set<string>();

export interface CreatedProjectRepository {
  fullName: string;
  url: string;
  /** project_repository.id of the linked repository. */
  projectRepositoryId: string;
}

/**
 * Creates the repository on GitHub exactly as planned and links it to the
 * project. Refuses when the plan differs from the one confirmed.
 */
export async function createProjectRepository(
  actor: Actor,
  projectId: string,
  input: unknown,
  confirmedFingerprint: string,
): Promise<CreatedProjectRepository> {
  const plan = await planNewRepository(actor, projectId, input);
  if (plan.fingerprint !== confirmedFingerprint) {
    throw new OperationError("conflict", STALE_REPOSITORY_PLAN_MESSAGE);
  }
  const key = plan.fullName.toLowerCase();
  if (inFlight.has(key)) {
    throw new OperationError(
      "conflict",
      "To repozytorium jest właśnie tworzone. Poczekaj chwilę.",
    );
  }
  inFlight.add(key);
  try {
    const request = {
      name: plan.name,
      description: plan.description,
      private: plan.visibility === "private",
    };
    const created =
      plan.template === null
        ? await createOrgRepository(request)
        : await generateOrgRepository(plan.template, request);
    clearOrgReposCache();
    // The repository exists from here on: nothing below may undo it.
    try {
      await recordAccessEvent(db, {
        provider: "github",
        action: "create_repository",
        targetKind: "github_repo",
        targetId: String(created.id),
        subjectSnapshot: { memberName: null, account: null },
        detail: [
          created.fullName,
          plan.visibility === "public" ? "publiczne" : "prywatne",
          plan.template === null
            ? "puste, z README"
            : `z szablonu ${plan.template.fullName}`,
        ].join(", "),
        triggeredByMemberId: actor.permissions.memberId,
      });
    } catch (error) {
      console.warn("[github] recording a created repository failed:", error);
    }
    try {
      const [linked] = await db
        .insert(projectRepository)
        .values({
          projectId,
          githubRepoFullName: created.fullName,
          githubRepoId: String(created.id),
        })
        .returning({ id: projectRepository.id });
      return {
        fullName: created.fullName,
        url: created.htmlUrl,
        projectRepositoryId: linked.id,
      };
    } catch (error) {
      console.warn("[github] linking a created repository failed:", error);
      throw new OperationError(
        "conflict",
        `Repozytorium ${created.fullName} powstało na GitHubie (${created.htmlUrl}), ale nie udało się go przypisać do projektu. Przypisz je w Ustawienia → GitHub → Repozytoria.`,
      );
    }
  } finally {
    inFlight.delete(key);
  }
}

/** Templates for the form; GitHub being unreachable only leaves the empty repository. */
export async function loadRepositoryTemplates(actor: Actor): Promise<{
  templates: {
    id: string;
    fullName: string;
    description: string | null;
    language: string | null;
  }[];
  failed: boolean;
}> {
  assertCanCreate(actor);
  try {
    const found = await listTemplateRepositories();
    return {
      templates: found.map((entry) => ({ ...entry, id: String(entry.id) })),
      failed: false,
    };
  } catch (error) {
    console.warn("[github] listing template repositories failed:", error);
    return { templates: [], failed: true };
  }
}
