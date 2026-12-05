import type {
  IssuesEvent,
  PullRequestEvent,
  PushEvent,
  RepositoryEvent,
} from "@octokit/webhooks-types";

import { handleIssuesEvent } from "@/lib/integrations/github-webhooks/issues";
import { handlePullRequestEvent } from "@/lib/integrations/github-webhooks/pull-request";
import { handlePushEvent } from "@/lib/integrations/github-webhooks/push";
import { handleRepositoryEvent } from "@/lib/integrations/github-webhooks/repository";

/** Payload is trusted: the route verifies the HMAC signature before dispatching. */
export async function handleGithubWebhook(
  event: string,
  payload: unknown,
): Promise<void> {
  switch (event) {
    case "push": {
      await handlePushEvent(payload as PushEvent);
      break;
    }
    case "pull_request": {
      await handlePullRequestEvent(payload as PullRequestEvent);
      break;
    }
    case "issues": {
      await handleIssuesEvent(payload as IssuesEvent);
      break;
    }
    case "repository": {
      await handleRepositoryEvent(payload as RepositoryEvent);
      break;
    }
    default: {
      break;
    }
  }
}
