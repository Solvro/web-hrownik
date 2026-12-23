import { RequestError } from "@octokit/request-error";

import { getGithubOrgClient } from "@/lib/integrations/github";
import { OperationError } from "@/lib/operation-error";
import { REPOSITORY_NAME_TAKEN_MESSAGE } from "@/lib/schemas/repositories";

export interface TemplateRepository {
  id: number;
  fullName: string;
  description: string | null;
  language: string | null;
}

export interface CreatedRepository {
  id: number;
  fullName: string;
  htmlUrl: string;
}

async function requireClient() {
  const client = await getGithubOrgClient();
  if (client === null) {
    throw new OperationError(
      "conflict",
      "Integracja z GitHubem nie jest skonfigurowana.",
    );
  }
  return client;
}

/**
 * The organization's repositories marked as templates on GitHub. The board
 * controls the catalogue there; archived ones can't be used any more.
 */
export async function listTemplateRepositories(): Promise<
  TemplateRepository[]
> {
  const { octokit, org } = await requireClient();
  const repos = await octokit.paginate(octokit.rest.repos.listForOrg, {
    org,
    per_page: 100,
  });
  return repos
    .filter((repo) => repo.is_template === true && repo.archived !== true)
    .map((repo) => ({
      id: repo.id,
      fullName: repo.full_name,
      description: repo.description,
      language: repo.language ?? null,
    }))
    .toSorted((a, b) => a.fullName.localeCompare(b.fullName));
}

/** Whether a repository of that name exists in the organization already. */
export async function orgRepositoryExists(name: string): Promise<boolean> {
  const { octokit, org } = await requireClient();
  try {
    await octokit.rest.repos.get({ owner: org, repo: name });
    return true;
  } catch (error) {
    if (error instanceof RequestError && error.status === 404) {
      return false;
    }
    throw error;
  }
}

function isNameTaken(error: unknown): boolean {
  return (
    error instanceof RequestError &&
    error.status === 422 &&
    JSON.stringify(error.response?.data ?? "").includes("already exists")
  );
}

function refusal(error: unknown): never {
  if (isNameTaken(error)) {
    throw new OperationError("conflict", REPOSITORY_NAME_TAKEN_MESSAGE, "name");
  }
  if (error instanceof RequestError && error.status === 403) {
    throw new OperationError(
      "forbidden",
      "GitHub odmówił utworzenia repozytorium. Sprawdź uprawnienia aplikacji i ustawienia organizacji.",
    );
  }
  throw error;
}

interface CreateInput {
  name: string;
  description: string;
  private: boolean;
}

/**
 * Creates the repository, empty apart from a README. The response is what the
 * caller records: GitHub may need a moment before the repository can be read
 * back everywhere, so nothing here looks it up again.
 */
export async function createOrgRepository(
  input: CreateInput,
): Promise<CreatedRepository> {
  const { octokit, org } = await requireClient();
  try {
    const { data } = await octokit.rest.repos.createInOrg({
      org,
      name: input.name,
      description: input.description === "" ? undefined : input.description,
      private: input.private,
      auto_init: true,
    });
    return { id: data.id, fullName: data.full_name, htmlUrl: data.html_url };
  } catch (error) {
    return refusal(error);
  }
}

/**
 * Creates the repository from a template. GitHub copies the files after it
 * answers, so the repository may look empty for a short while.
 */
export async function generateOrgRepository(
  template: { fullName: string },
  input: CreateInput,
): Promise<CreatedRepository> {
  const { octokit, org } = await requireClient();
  const [templateOwner, templateRepo] = template.fullName.split("/");
  try {
    const { data } = await octokit.rest.repos.createUsingTemplate({
      template_owner: templateOwner,
      template_repo: templateRepo,
      owner: org,
      name: input.name,
      description: input.description === "" ? undefined : input.description,
      private: input.private,
      include_all_branches: false,
    });
    return { id: data.id, fullName: data.full_name, htmlUrl: data.html_url };
  } catch (error) {
    return refusal(error);
  }
}
