# HRownik

HRownik is an internal operations system for Koło Naukowe Solvro.

It is meant to be the single source of truth for the people, sections, projects, teams and relationships that make up the organization. The project was created because the same organizational data used to live in too many places at once: the website, documentation pages, Discord, GitHub, project READMEs, Google Drive spreadsheets and other ad-hoc files.

When those sources drift apart, it becomes hard to know which data is current, who belongs to which team, who leads a project, what repositories belong to what project, and what changed over time. HRownik brings that information into one place and keeps history where it matters.

## Who It Is For

- The board, to manage members, sections, projects and organizational relationships in one place.
- Project leads, to keep project teams, roles and repositories up to date.
- Members, to view and maintain their own organizational profile and see their project history.

## What It Covers

- Member profiles with statuses, contact links, university-related data, section membership and role history.
- Project records with status, visibility, production links, Drive links, repositories and teams.
- Team membership with project-specific roles and historical join/leave dates.
- Sections and organizational roles, including board and section-level responsibilities.
- GitHub repository connections, project activity and member activity.
- Permission-aware access so different users can manage only the data they are responsible for.
- Onboarding and synchronization hooks for keeping external services aligned with HRownik data.

## Why It Exists

HRownik reduces duplicated work and stale records. Instead of updating the same member, project or team information across multiple tools, Solvro can maintain it in one place and use that source to support the rest of the organization.

The goal is not just to store data, but to preserve organizational continuity: who was involved, when things changed, how projects evolved, and what the current state of the organization actually is.

## Local Development

Requirements: Node.js ≥ 22.12, pnpm and Docker.

```bash
cp .env.example .env            # fill in at least the admin account
docker compose up -d --wait     # Postgres 17, same as CI; POSTGRES_PORT=5433 if 5432 is taken
pnpm install
pnpm db:migrate
pnpm db:seed                    # roles, permission groups and the admin account
pnpm dev
```

In development, sign in at `/login/email` with the seeded `ADMIN_EMAIL` and
`ADMIN_PASSWORD` from `.env`. Run `pnpm db:seed` again if you change the password.

Tests:

```bash
pnpm test --project unit        # pure logic, no database needed
TEST_DATABASE_URL=postgresql://hrownik:hrownik@localhost:5432/hrownik pnpm test
```

Integration tests create a throwaway database on the server `TEST_DATABASE_URL` points at (migrated and seeded from scratch) and drop it when they finish, so the database named in the URL is never modified.

### Repository identity migration

Migration `0029_repository_identity` enforces one project registration per known GitHub repository ID. Before upgrading an existing database, check for duplicates:

```sql
SELECT github_repo_id, array_agg(github_repo_full_name) AS names
FROM project_repository
WHERE github_repo_id <> '0'
GROUP BY github_repo_id
HAVING count(*) > 1;
```

Resolve any returned registrations deliberately before migrating; unlinking a registration cascades to its activity and team assignments. The migration does not merge or delete registrations. Legacy `"0"` IDs mean unknown and are excluded from the unique index until webhook or activity reconciliation recovers their real IDs. New registrations always require a real ID from GitHub. Repository names are display metadata and no longer unique.

Legacy registrations also reserve their stored name until an ID is recovered, so they cannot be registered again from the repository picker. Permission scans and changes resolve the current repository name by GitHub ID before using name-based API endpoints. Recovery of a legacy ID is conditional: a stale webhook or activity sync cannot overwrite an ID recovered by another request.

## Integrations (Discord and GitHub)

Integrations are optional: a provider whose variables are missing is simply disabled. Scans never change a platform. Access changes are always shown as a diff and applied only after confirmation.

### Environment variables

| Variable                                                             | Purpose                                                     |
| -------------------------------------------------------------------- | ----------------------------------------------------------- |
| `BETTER_AUTH_SECRET`                                                 | Signs sessions and the GitHub OAuth state cookie.           |
| `CRON_SECRET`                                                        | Bearer token required by the cron endpoints.                |
| `DISCORD_BOT_TOKEN`, `DISCORD_GUILD_ID`, `DISCORD_INVITE_CHANNEL_ID` | Discord bot, server and the channel invites are created in. |
| `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_ORG`              | GitHub App and the organization it is installed on.         |
| `GITHUB_WEBHOOK_SECRET`                                              | Verifies webhook deliveries.                                |
| `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`                   | OAuth, so members can link their own GitHub account.        |

### Discord bot

Enable the **Server Members** privileged intent. Permissions: View Channels, Create Invite, Manage Roles and Kick Members. The bot's role must sit above every role HRownik maps.

### GitHub App

- Organization permissions: Members (read and write).
- Repository permissions: Administration (read and write, for team repository permissions), Contents, Issues, Pull requests and Metadata (read).
- Webhook URL `<NEXT_PUBLIC_APP_URL>/api/v1/webhooks/github` with the secret from `GITHUB_WEBHOOK_SECRET`. Subscribe to: organization, membership, team, member, repository, installation, installation_repositories, push, pull_request and issues.
- Callback URL (user authorization): `<NEXT_PUBLIC_APP_URL>/api/v1/github/oauth/callback`.

### Cron

Schedule both endpoints with `Authorization: Bearer $CRON_SECRET`:

```bash
curl -X POST -H "Authorization: Bearer $CRON_SECRET" "$NEXT_PUBLIC_APP_URL/api/v1/cron/access-scan"    # e.g. hourly
curl -X POST -H "Authorization: Bearer $CRON_SECRET" "$NEXT_PUBLIC_APP_URL/api/v1/cron/access-worker"  # e.g. every 5 minutes
```

### First deploy checklist

1. Deploy with the variables above and run the migrations.
2. Run the first scan (`access-scan`).
3. Review the discovered accounts, proposed mappings and rules in the integration settings before applying anything. Nothing is changed on Discord or GitHub until you confirm a diff.
