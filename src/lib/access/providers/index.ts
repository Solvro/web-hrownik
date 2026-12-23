import { discordProvider } from "./discord";
import { githubAccessProvider } from "./github";
import { googleDriveProvider } from "./google-drive";
import type { AccessProvider } from "./types";

/**
 * Production providers, one line each. The registry reads this list
 * itself, so every consumer (actions, pages, routes, cron) sees them
 * without relying on a side-effect import.
 */
export const builtInProviders: AccessProvider[] = [
  discordProvider,
  githubAccessProvider,
  googleDriveProvider,
];
