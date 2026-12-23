import type {
  InstallationEvent,
  InstallationRepositoriesEvent,
  IssuesEvent,
  MemberEvent,
  MembershipEvent,
  OrganizationEvent,
  PullRequestEvent,
  PushEvent,
  RepositoryEvent,
  TeamEvent,
} from "@octokit/webhooks-types";

import { handleRepositoryEvent } from "@/lib/integrations/github-repositories";
import { handleInstallationEvent } from "@/lib/integrations/github-webhooks/installation";
import { handleIssuesEvent } from "@/lib/integrations/github-webhooks/issues";
import { handleMemberEvent } from "@/lib/integrations/github-webhooks/member";
import { handleMembershipEvent } from "@/lib/integrations/github-webhooks/membership";
import { handleOrganizationEvent } from "@/lib/integrations/github-webhooks/organization";
import { handlePullRequestEvent } from "@/lib/integrations/github-webhooks/pull-request";
import { handlePushEvent } from "@/lib/integrations/github-webhooks/push";
import { handleTeamEvent } from "@/lib/integrations/github-webhooks/team";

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
    case "organization": {
      await handleOrganizationEvent(payload as OrganizationEvent);
      break;
    }
    case "membership": {
      await handleMembershipEvent(payload as MembershipEvent);
      break;
    }
    case "team": {
      await handleTeamEvent(payload as TeamEvent);
      break;
    }
    case "member": {
      await handleMemberEvent(payload as MemberEvent);
      break;
    }
    case "installation":
    case "installation_repositories": {
      handleInstallationEvent(
        payload as InstallationEvent | InstallationRepositoriesEvent,
      );
      break;
    }
    default: {
      break;
    }
  }
}
