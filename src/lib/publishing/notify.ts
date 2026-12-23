import { env } from "@/env";
import { getGithubOrgClient } from "@/lib/integrations/github";
import type { GithubOrgClient } from "@/lib/integrations/github";

export interface NotificationTargets {
  website: { url: string; secret: string } | null;
  /** "owner/repo" whose workflow rebuilds the docs. */
  docsRepository: string | null;
}

export function notificationTargets(): NotificationTargets {
  const url = env.WEBSITE_REVALIDATE_URL;
  const secret = env.WEBSITE_REVALIDATE_SECRET;
  return {
    website: url === undefined || secret === undefined ? null : { url, secret },
    docsRepository: env.DOCS_REPOSITORY ?? null,
  };
}

export const DATA_CHANGED_EVENT = "hrownik-data-changed";

async function revalidateWebsite(
  { url, secret }: NonNullable<NotificationTargets["website"]>,
  send: typeof fetch,
) {
  const response = await send(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${secret}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ event: DATA_CHANGED_EVENT }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    throw new Error(`Website revalidation answered ${String(response.status)}`);
  }
}

async function dispatchDocumentationBuild(
  repository: string,
  client: GithubOrgClient | null,
) {
  if (client === null) {
    throw new Error("GitHub App is not configured");
  }
  const [owner, repo] = repository.split("/");
  await client.octokit.rest.repos.createDispatchEvent({
    owner,
    repo,
    event_type: DATA_CHANGED_EVENT,
  });
}

/** Tells the website and the docs to reload. Failures are only logged. */
export async function sendDataChangedNotifications(
  { website, docsRepository }: NotificationTargets,
  {
    send = fetch,
    getGithubClient = getGithubOrgClient,
  }: {
    send?: typeof fetch;
    getGithubClient?: () => Promise<GithubOrgClient | null>;
  } = {},
): Promise<void> {
  const results = await Promise.allSettled([
    website === null ? Promise.resolve() : revalidateWebsite(website, send),
    docsRepository === null
      ? Promise.resolve()
      : getGithubClient().then(async (client) =>
          dispatchDocumentationBuild(docsRepository, client),
        ),
  ]);
  for (const result of results) {
    if (result.status === "rejected") {
      console.warn("[publishing] notification failed", result.reason);
    }
  }
}
