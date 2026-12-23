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
- GitHub repository connections, new repositories from templates, project activity and member activity.
- Permission-aware access so different users can manage only the data they are responsible for.
- Discord, GitHub and Google Drive access kept in line with HRownik data, always after confirmation.
- A knowledge base, club and project budgets, board meetings and the closing procedure of completed projects.
- Publishing consented data to READMEs and, through the API, to the website and docs.

## Why It Exists

HRownik reduces duplicated work and stale records. Instead of updating the same member, project or team information across multiple tools, Solvro can maintain it in one place and use that source to support the rest of the organization.

The goal is not just to store data, but to preserve organizational continuity: who was involved, when things changed, how projects evolved, and what the current state of the organization actually is.

## Local Development

Requirements: Node.js ≥ 22.22.1 (the version used in CI is pinned under `volta` in `package.json`), pnpm and Docker.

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
E-mail sign-in exists only in development. Elsewhere people sign in with Solvro Auth (`OIDC_*`) or USOS (`USOS_*`), see `.env.example`.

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

## Integrations (Discord, GitHub and Google Drive)

Integrations are optional: a provider whose variables are missing is simply disabled. Scans never change a platform. Access changes are always shown as a diff and applied only after confirmation.

### Environment variables

| Variable                                                             | Purpose                                                     |
| -------------------------------------------------------------------- | ----------------------------------------------------------- |
| `BETTER_AUTH_SECRET`                                                 | Signs sessions and the GitHub OAuth state cookie.           |
| `CRON_SECRET`                                                        | Bearer token required by the cron endpoints.                |
| `DISCORD_BOT_TOKEN`, `DISCORD_GUILD_ID`, `DISCORD_INVITE_CHANNEL_ID` | Discord bot, server and the channel invites are created in. |
| `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_ORG`              | GitHub App and the organization it is installed on.         |
| `GITHUB_WEBHOOK_SECRET`                                              | Verifies webhook deliveries.                                |
| `GITHUB_REPORTS_REPOSITORY`, `GITHUB_REPORTS_PROJECT_NUMBER`         | Optional: tasks for the reports of completed projects.      |
| `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`                   | OAuth, so members can link their own GitHub account.        |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` | Service account that manages members of the shared drives.  |

A project that isn't public gets a task without its name (generic title, link by id) unless `GITHUB_REPORTS_REPOSITORY` is private.

### Discord bot

Enable the **Server Members** privileged intent. Permissions: View Channels, Create Invite, Manage Roles and Kick Members. The bot's role must sit above every role HRownik maps.

### GitHub App

- Organization permissions: Members (read and write) and Projects (read, for connecting a project to a GitHub Project; read and write if `GITHUB_REPORTS_PROJECT_NUMBER` is set).
- Repository permissions: Administration (read and write, for team repository permissions and for creating repositories, with or without a template), Contents (read and write, to publish team sections and to dispatch the docs build), Pull requests (read and write, for protected default branches), Issues and Metadata (read). `GITHUB_REPORTS_REPOSITORY` additionally needs Issues (read and write). GitHub's Administration write permission also allows deleting repositories. HRownik never does that; it needs the permission only to set team permissions and to create repositories. A repository HRownik creates is only visible to the app when the installation covers all repositories of the organization.
- Webhook URL `<NEXT_PUBLIC_APP_URL>/api/v1/webhooks/github` with the secret from `GITHUB_WEBHOOK_SECRET`. Subscribe to: organization, membership, team, member, repository, installation, installation_repositories, push, pull_request and issues.
- Callback URL (user authorization): `<NEXT_PUBLIC_APP_URL>/api/v1/github/oauth/callback`.

### Google Drive

1. In [Google Cloud Console](https://console.cloud.google.com/) create (or pick) a project and enable the **Google Drive API**.
2. Create a service account in **IAM & Admin → Service Accounts**. It needs no IAM roles and no domain-wide delegation. Create a JSON key for it.
3. Set `GOOGLE_SERVICE_ACCOUNT_EMAIL` to the key's `client_email` and `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` to its `private_key` (on one line, with the literal `\n` sequences).
4. Add that address to each shared drive as **Manager**. The drive's settings, or the Workspace admin's, must allow it to add people from outside the organization.
5. In HRownik open **Dysk Google**, paste the drive's link, add the suggested rule under **Reguły dostępu** and run a scan.

HRownik identifies people by e-mail: the `@student.pwr.edu.pl` address from the member profile, or another one the board sets there. It never removes or downgrades drive managers or its own account, and never changes group, domain or link sharing.

### Publishing data

Only members who agreed („Pokazuj mnie na stronie Solvro i w dokumentacji” in their profile) are published. Nobody is opted in by default.

`pnpm import:directus-team` fills empty profile fields from the website's Directus, matching members by name (names shared by several members are skipped and reported; `--dry-run` writes nothing). It grants the consent to the people it matches, as they are already on the website, only with `--grant-consent`. That is refused once any member has the consent, because somebody may have withdrawn theirs; `--force` overrides it.

`GET /api/v1/public/team` (any API key) returns what the website and docs may show: the active board, sections with current members and public active projects with teams. People have their name, photo, bio, social links and roles only.

Optionally, HRownik says when this data changes (both are off while unset, failures are only logged):

| Variable                                              | Purpose                                                                                                                                                         |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WEBSITE_REVALIDATE_URL`, `WEBSITE_REVALIDATE_SECRET` | `POST` to the URL with `Authorization: Bearer <secret>` and `{"event":"hrownik-data-changed"}`.                                                                 |
| `DOCS_REPOSITORY`                                     | `owner/repo` receiving a `repository_dispatch` of type `hrownik-data-changed`. The GitHub App needs **Contents: read and write** and access to that repository. |

#### Sections in READMEs

HRownik rewrites only what is between a pair of markers; the rest of the file stays as it is. Files without markers are never written, and broken (missing, repeated or reversed) markers are reported instead of fixed. Markers inside code blocks are ignored.

| Markers                                                                    | Where                                                 | Content                                                   |
| -------------------------------------------------------------------------- | ----------------------------------------------------- | --------------------------------------------------------- |
| `<!-- hrownik-team-section-start -->`, `<!-- hrownik-team-section-end -->` | a project repository's README                         | the project's teams                                       |
| `hrownik-board-section` (`-start`, `-end`)                                 | `profile/README.md` in `.github` or `.github-private` | the active board                                          |
| `hrownik-projects-section`                                                 | `profile/README.md` in `.github` or `.github-private` | public projects                                           |
| `hrownik-members-section`                                                  | `profile/README.md` in `.github-private` only         | everyone who hasn't left, whatever they agreed to publish |

In the team and board sections names appear only for members who agreed to be published; others with a linked GitHub account appear as their login, the rest are left out. A public repository of a project that isn't public shows only the members who agreed.

Withdrawing consent, becoming inactive or being deleted updates the sections published earlier even with automatic updates off; what could not be removed stays listed on the publishing page. A members list found in a repository that became public is emptied at the next publication.

Project sections are published from the project page (with a diff preview), and after changes when „Aktualizuj automatycznie” is on (off by default). The organization profile is published by hand from **Ustawienia → GitHub → Publikowanie**. When the default branch refuses the commit, HRownik opens one pull request from the branch `hrownik/team-section`.

### Cron

Schedule both endpoints with `Authorization: Bearer $CRON_SECRET`:

```bash
curl -X POST -H "Authorization: Bearer $CRON_SECRET" "$NEXT_PUBLIC_APP_URL/api/v1/cron/access-scan"    # e.g. hourly
curl -X POST -H "Authorization: Bearer $CRON_SECRET" "$NEXT_PUBLIC_APP_URL/api/v1/cron/access-worker"  # e.g. every 5 minutes
```

### First deploy checklist

1. Deploy with the variables above and run the migrations.
2. Run the first scan (`access-scan`).
3. Review the discovered accounts, proposed mappings and rules in the integration settings before applying anything. Nothing is changed on Discord, GitHub or Google Drive until you confirm a diff.

## API and MCP

Both use keys from **Ustawienia → Klucze API**, sent as `Authorization: Bearer hrk_…`. A key's own access is either read-only or read and write. Writes act on behalf of the member who created the key, with their current permissions. As in the app, nothing about a person with higher permissions than theirs can be changed. Reads, like the app's pages, show the club's data to any key; only e-mails and HR notes (and, over MCP, the student index and Discord name) need a write key whose owner manages members.

### REST

`GET` endpoints under `/api/v1` (`/members`, `/projects`, `/sections`, `/boards`, `/roles`, `/public/team`) work with any key. Write endpoints use `POST` to create and `PATCH` to edit, and need a write key. Permanent deletion is only available in the app.

| Request                                                  | Same as MCP tool                        |
| -------------------------------------------------------- | --------------------------------------- |
| `POST /members`, `PATCH /members/:id`                    | `create_member`, `update_member`        |
| `POST /role-assignments`, `PATCH /role-assignments/:id`  | `assign_role`, `update_role_assignment` |
| `POST /sections`, `PATCH /sections/:id`                  | `create_section`, `update_section`      |
| `POST /projects`, `PATCH /projects/:id`                  | `create_project`, `update_project`      |
| `POST /projects/:id/teams`, `PATCH /teams/:id`           | `create_team`, `update_team`            |
| `POST /teams/:id/members`, `PATCH /team-memberships/:id` | `add_team_member`, `update_team_member` |

The body is that tool's input without the ID from the path. `GET /api/v1/commands` returns every endpoint with the JSON schema of its body. For example, putting someone in a section:

```bash
curl -X POST "$NEXT_PUBLIC_APP_URL/api/v1/role-assignments" \
  -H "Authorization: Bearer hrk_…" -H "Content-Type: application/json" \
  -d '{"memberId":"…","roleDefinitionId":"<„członek” from /roles?scope=section>","sectionId":"…"}'
```

Edits need the IDs of existing assignments. Read them with `include`, e.g. `GET /members/:id?include=roleAssignments,teamMemberships`, `GET /sections/:id?include=roleAssignments` (section membership is the „członek” role; `include=members` reads an old table that is no longer written), `GET /projects/:id?include=teams.members` or `GET /boards/active?include=roleAssignments`.

An edit changes only the fields you send; `null` clears a field. `emails` replaces the whole list; `GET /members/:id` shows it to keys that may edit it. A project's `endedAt` from REST reads only counts while its `status` is `completed` (a reopened project keeps the date of its last completion). Writes take days (`YYYY-MM-DD`, Europe/Warsaw); REST reads return timestamps, so convert them to Europe/Warsaw before taking the day. Run the server with `TZ=Europe/Warsaw` so stored days match. A role works as soon as it is saved, so start and end dates can't be in the future, except for roles in an upcoming board term. Such a role can be withdrawn before it starts by sending only an end date of today.

A change that affects Discord, GitHub or Google Drive answers `428` and saves nothing. The response lists the platform changes. Repeat the same request with a decision for each platform:

```json
{
  "name": "…",
  "confirmation": {
    "platforms": {
      "github": { "apply": true, "fingerprint": "<from the response>" },
      "discord": { "apply": false }
    }
  }
}
```

### MCP

The MCP server is at `/api/v1/mcp` (Streamable HTTP). Every write endpoint is also a tool, next to tools for searching and reading. A read-only key doesn't see the write tools.

```bash
claude mcp add --transport http hrownik "$NEXT_PUBLIC_APP_URL/api/v1/mcp" \
  --header "Authorization: Bearer hrk_…"
```

The client has to support custom headers; OAuth isn't available.

### Adding an operation

1. Put the permission check, validation and database change in `src/lib/<domain>/operations.ts` and call it from the server action.
2. Describe it with `defineCommand` in `src/lib/api/commands/` and add it to `WRITE_COMMANDS`. This makes it an MCP tool.
3. Add a REST route that calls `handleCommand`.
