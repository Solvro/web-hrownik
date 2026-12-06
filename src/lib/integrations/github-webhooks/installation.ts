import type {
  InstallationEvent,
  InstallationRepositoriesEvent,
} from "@octokit/webhooks-types";

import { invalidateGithubClient } from "@/lib/integrations/github";

/**
 * The app was (re)installed, suspended or its permissions or repository
 * selection changed: drop the cached client so the next call re-resolves the
 * installation and mints a fresh token.
 */
export function handleInstallationEvent(
  _event: InstallationEvent | InstallationRepositoriesEvent,
): void {
  invalidateGithubClient();
}
