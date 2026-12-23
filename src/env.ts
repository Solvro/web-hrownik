import { createEnv } from "@t3-oss/env-nextjs";
import * as z from "zod";

export const env = createEnv({
  // Treat unset-but-present ("KEY=") env vars the same as fully absent ones,
  // so optional integrations left blank in .env don't fail validation.
  emptyStringAsUndefined: true,
  server: {
    DATABASE_URL: z.string().trim().min(1),
    ADMIN_EMAIL: z.email(),
    ADMIN_PASSWORD: z.string().trim().min(1),

    // Solvro Auth (self-hosted Keycloak) — OIDC login via better-auth generic-oauth.
    // Left optional: the plugin is only registered when all three are set.
    OIDC_ISSUER_URL: z.url().optional(),
    OIDC_CLIENT_ID: z.string().trim().min(1).optional(),
    OIDC_CLIENT_SECRET: z.string().trim().min(1).optional(),

    // USOS login via better-auth-usos. Optional for the same reason as above.
    USOS_BASE_URL: z.url().optional(),
    USOS_CONSUMER_KEY: z.string().trim().min(1).optional(),
    USOS_CONSUMER_SECRET: z.string().trim().min(1).optional(),
    USOS_EMAIL_DOMAIN: z.string().trim().min(1).optional(),

    // GitHub org integration (member/repo/team automation) — wired up starting Phase 1/2.
    GITHUB_APP_ID: z.string().trim().min(1).optional(),
    GITHUB_APP_PRIVATE_KEY: z.string().trim().min(1).optional(),
    GITHUB_ORG: z.string().trim().min(1).optional(),
    // Signs the "Połącz GitHub" state cookie (better-auth reads the same
    // variable itself). Falls back to the app client secret when unset.
    BETTER_AUTH_SECRET: z.string().trim().min(1).optional(),
    // User-to-server OAuth of the same GitHub App ("Połącz GitHub"). The
    // feature is hidden while either is unset. Callback URL to register on
    // the app: <NEXT_PUBLIC_APP_URL>/api/v1/github/oauth/callback.
    GITHUB_APP_CLIENT_ID: z.string().trim().min(1).optional(),
    GITHUB_APP_CLIENT_SECRET: z.string().trim().min(1).optional(),
    // Verifies POST /api/webhooks/github requests (set the same value as the
    // GitHub App's "Webhook secret").
    GITHUB_WEBHOOK_SECRET: z.string().trim().min(1).optional(),

    // Where the "fill in the project report" task of a completed project is
    // created (owner/name), and optionally the GitHub Project it's added to.
    GITHUB_REPORTS_REPOSITORY: z
      .string()
      .trim()
      .regex(/^[\w.-]+\/[\w.-]+$/u)
      .optional(),
    GITHUB_REPORTS_PROJECT_NUMBER: z.coerce
      .number()
      .int()
      .positive()
      .optional(),

    // Discord automation (invites, role sync) — wired up starting Phase 1.
    DISCORD_BOT_TOKEN: z.string().trim().min(1).optional(),
    DISCORD_GUILD_ID: z.string().trim().min(1).optional(),
    // Channel the bot creates onboarding invite links for.
    DISCORD_INVITE_CHANNEL_ID: z.string().trim().min(1).optional(),

    // Google Drive shared drive access. The service account is added to each
    // drive as its manager; no domain-wide delegation.
    GOOGLE_SERVICE_ACCOUNT_EMAIL: z.email().optional(),
    GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: z.string().trim().min(1).optional(),

    // Bearer token for the scheduled jobs under /api/v1/cron/* (access scan
    // and operation worker); the routes answer 503 while it's unset.
    CRON_SECRET: z.string().trim().min(1).optional(),

    TOPWR_API_BASE_URL: z.url().default("https://api.topwr.solvro.pl"),

    // Told after published data changes (POST with the secret as a bearer
    // token); off while either is unset.
    WEBSITE_REVALIDATE_URL: z.url().optional(),
    WEBSITE_REVALIDATE_SECRET: z.string().trim().min(1).optional(),
    // "owner/repo" of the docs, sent a `repository_dispatch` through the
    // GitHub App.
    DOCS_REPOSITORY: z
      .string()
      .trim()
      .regex(/^[\w.-]+\/[\w.-]+$/)
      .optional(),
  },
  client: {
    NEXT_PUBLIC_APP_URL: z.url().default("http://localhost:3000"),
  },
  runtimeEnv: {
    DATABASE_URL: process.env.DATABASE_URL,
    ADMIN_EMAIL: process.env.ADMIN_EMAIL,
    ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
    OIDC_ISSUER_URL: process.env.OIDC_ISSUER_URL,
    OIDC_CLIENT_ID: process.env.OIDC_CLIENT_ID,
    OIDC_CLIENT_SECRET: process.env.OIDC_CLIENT_SECRET,
    USOS_BASE_URL: process.env.USOS_BASE_URL,
    USOS_CONSUMER_KEY: process.env.USOS_CONSUMER_KEY,
    USOS_CONSUMER_SECRET: process.env.USOS_CONSUMER_SECRET,
    USOS_EMAIL_DOMAIN: process.env.USOS_EMAIL_DOMAIN,
    GITHUB_APP_ID: process.env.GITHUB_APP_ID,
    GITHUB_APP_PRIVATE_KEY: process.env.GITHUB_APP_PRIVATE_KEY,
    GITHUB_ORG: process.env.GITHUB_ORG,
    BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
    GITHUB_APP_CLIENT_ID: process.env.GITHUB_APP_CLIENT_ID,
    GITHUB_APP_CLIENT_SECRET: process.env.GITHUB_APP_CLIENT_SECRET,
    GITHUB_WEBHOOK_SECRET: process.env.GITHUB_WEBHOOK_SECRET,
    GITHUB_REPORTS_REPOSITORY: process.env.GITHUB_REPORTS_REPOSITORY,
    GITHUB_REPORTS_PROJECT_NUMBER: process.env.GITHUB_REPORTS_PROJECT_NUMBER,
    DISCORD_BOT_TOKEN: process.env.DISCORD_BOT_TOKEN,
    DISCORD_GUILD_ID: process.env.DISCORD_GUILD_ID,
    DISCORD_INVITE_CHANNEL_ID: process.env.DISCORD_INVITE_CHANNEL_ID,
    GOOGLE_SERVICE_ACCOUNT_EMAIL: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
    GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY:
      process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY,
    CRON_SECRET: process.env.CRON_SECRET,
    TOPWR_API_BASE_URL: process.env.TOPWR_API_BASE_URL,
    WEBSITE_REVALIDATE_URL: process.env.WEBSITE_REVALIDATE_URL,
    WEBSITE_REVALIDATE_SECRET: process.env.WEBSITE_REVALIDATE_SECRET,
    DOCS_REPOSITORY: process.env.DOCS_REPOSITORY,
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
  },
});
