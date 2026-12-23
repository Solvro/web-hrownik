# HRownik — plan implementacji

Źródło wymagań: [FEATURES.md](./FEATURES.md). Ten dokument rozbija je na fazy, ze szczegółowym planem dla zrealizowanych fundamentów i backlogiem dla kolejnych modułów.

## Założenia i decyzje

- **Stack**: Next.js 16 (App Router — uwaga: ma breaking changes względem danych treningowych, przed pisaniem kodu sprawdzać `node_modules/next/dist/docs/`), TypeScript, Tailwind v4, shadcn/ui, Drizzle ORM + Postgres (lokalnie z `compose.yaml` — Postgres 17 jak w CI), better-auth, `@solvro/config`, Vitest (`pnpm test`).
- **Formularze**: zawsze shadcn + react-hook-form + zod, zgodnie z `AGENTS.md` (`Field`/`FieldLabel`/`FieldError` + `Controller`).
- **Integracje** (GitHub, Discord, Solvro Auth/Keycloak) — dostępy są gotowe po stronie organizacji, ale plan zakłada **generyczne nazwy zmiennych środowiskowych** jako placeholdery do uzupełnienia w `.env` (patrz sekcja Konfiguracja).
- **Eventownik (import zgłoszeń rekrutacyjnych)** — poza MVP; zrealizowane w Fazie 4 jako import pliku XLSX eksportowanego z Eventownika (bez zmian po stronie Eventownika).
- **„Grupka"** (auto-dodawanie do grupy mailingowej w onboardingu) — cel nieokreślony, w MVP zostaje jako jawne TODO/no-op hook w pipeline onboardingu, bez konkretnej integracji.
- **USOS** — logowanie przez plugin [`better-auth-usos`](https://www.npmjs.com/package/better-auth-usos). Zintegrowane w Fazie 0 (`usosAuth` w `src/lib/auth.ts`).
- Plan pisany pod model danych, który da się rozbudowywać — ale **bez budowania na zapas** rzeczy spoza Fazy 1 (np. tabel pod Eventownik czy ranking aktywności trafiają dopiero do faz, w których faktycznie są potrzebne).
- **Migracja z Excela/Google Sheets** — obecne dane źródłowe są w `data/*.tsv`. Appka ma przejąć rolę source of truth, więc pola statusu, notatek HR, danych uczelnianych i historii projektów muszą odpowiadać arkuszom bez utraty kluczowego kontekstu.
- **Zastępowanie małych arkuszy** — kolejne moduły, szczególnie finanse i planowanie budżetu, mają przenosić dane z rozproszonych Exceli/Google Sheets do modelu danych HRownika, z kontrolą uprawnień i historią zmian.
- **Logo aplikacji** — statyczne logo trzymamy w `src/app/icon.png`, zgodnie z Next.js App Router file convention dla app icons. Nie przenosić do `public/`.

**Struktura plików**: server actions w `src/actions/<domena>.ts` (siostrzany katalog `src/app/`), komponenty (formularze, dialogi, panele) w `src/components/<domena>/`, zod schematy w `src/lib/schemas/<domena>.ts`. Foldery tras pod `src/app/` zawierają tylko `page.tsx`/`layout.tsx`. Szczegóły w `AGENTS.md`.

---

## Faza 0 — Fundamenty ✅ zrobione

1. **Konfiguracja środowiska** — `src/env.ts` (`@t3-oss/env-nextjs`, `emptyStringAsUndefined: true`, więc puste `KEY=` = brak integracji), wzór w `.env.example`:
   - `DATABASE_URL`; `ADMIN_EMAIL`, `ADMIN_PASSWORD` (konto bootstrapowe tworzone przez seed),
   - `OIDC_ISSUER_URL`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` (Solvro Auth / Keycloak),
   - `USOS_BASE_URL`, `USOS_CONSUMER_KEY`, `USOS_CONSUMER_SECRET`, `USOS_EMAIL_DOMAIN` (better-auth-usos),
   - `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_ORG`, `GITHUB_WEBHOOK_SECRET` (GitHub App),
   - `DISCORD_BOT_TOKEN`, `DISCORD_GUILD_ID`, `DISCORD_INVITE_CHANNEL_ID`,
   - `TOPWR_API_BASE_URL` (domyślnie `https://api.topwr.solvro.pl`), `NEXT_PUBLIC_APP_URL`.
   - Każda integracja jest opcjonalna i ma strażnika `is*Configured()` (`isGithubConfigured`, `isDiscordConfigured`) — bez konfiguracji jest no-op.
2. **Auth — `src/lib/auth.ts`** (better-auth, eksport `auth`; klient `authClient` w `src/lib/auth-client.ts`):
   - `genericOAuth` z helperem `keycloak` → Solvro Auth, rejestrowany tylko gdy ustawione są wszystkie trzy zmienne `OIDC_*`,
   - `usosAuth` z `better-auth-usos` (`userFields`: `studentNumber`, `usosId`, imię/nazwisko z profilu USOS),
   - `emailAndPassword` tylko w trybie deweloperskim (`NODE_ENV === "development"`), bez rejestracji.
3. **Schemat DB** — katalog `src/db/schema/` (`members.ts`, `sections.ts`, `roles.ts`, `boards.ts`, `projects.ts`, `github.ts`, `api-keys.ts`, `enums.ts`, `relations.ts`, `columns.helpers.ts`), `src/db/schema.ts` jako barrel, `src/db/auth-schema.ts` (tabele better-auth) bez zmian. Migracje Drizzle w `drizzle/`.
4. **Seed** — `pnpm db:seed` (`src/db/seed.ts`): domyślne definicje ról (sekcja: przewodniczący/wiceprzewodniczący/członek; zarząd: prezes/wiceprezes/sekretarz; zespół projektu: Project Manager/Tech Lead/programista/UI/UX designer/członek zespołu; projekt: Product Owner), grupy uprawnień („Zarząd", „Liderzy projektów", „Właściciele projektów"), kadencja „Aktualna kadencja" ustawiona jako aktywna, konto administratora z `ADMIN_EMAIL`/`ADMIN_PASSWORD` (`seedAdminUser`).
5. **Komponenty shadcn** w `src/components/ui/` (m.in. `table`, `dialog`, `dropdown-menu`, `badge`, `tabs`, `avatar`, `command`, `popover`, `combobox`, `field`, `select`, `sheet`, `sidebar`, `chart`) + własny `src/components/multi-select.tsx` (`command` + `popover` + `badge`, bo shadcn nie ma natywnego multi-selecta).

---

## Faza 1 — MVP (członkowie, role, projekty, uprawnienia) ✅ zrobione

### Model danych

```
member (src/db/schema/members.ts)
  id, user_id -> user.id (nullable, unique; powiązany przy pierwszym logowaniu)
  parent_id -> member.id (nullable; „rodzic" — osoba wprowadzająca do koła)
  full_name, github_username, discord_handle_hint  -- wskazówka do powiązania; konto Discord jest w external_account
  facebook_url, linkedin_url, instagram_url, website_url, photo_url
  student_index, study_department, study_field, study_year
  bio, show_on_website (Faza 8)
  status: enum member_status('new','active','inactive','honorary'), domyślnie 'active'
  created_at, updated_at

member_hr_note (src/db/schema/members.ts)
  member_id (PK) -> member.id (cascade)
  content, updated_at
  -- notatki HR poza tabelą member, żeby żaden generyczny odczyt (np. `include` w publicznym API) ich nie zwrócił;
  -- zapis przez setMemberHrNote / appendMemberHrNote (src/lib/member-hr-notes.ts)

member_email (src/db/schema/members.ts)
  id, member_id -> member.id (cascade)
  email (unique), kind: enum email_kind('login','notification')
  verified_at (nullable)

section (src/db/schema/sections.ts)
  id, name (unique), description

member_section (src/db/schema/sections.ts)
  -- legacy: tabela i relacje istnieją, ale członkostwo w sekcji jest
  -- zapisywane jako role_assignment ze scope 'section' (rola „członek")

role_definition (src/db/schema/roles.ts)
  id, scope: enum role_scope('section','project_team','project','board')
  name (unique per scope)

role_assignment (src/db/schema/roles.ts)
  id, member_id -> member.id
  role_definition_id -> role_definition.id (restrict)
  board_term_id | section_id | project_id (najwyżej jedno — CHECK num_nonnulls <= 1;
    zgodność ze scope definicji pilnowana w warstwie aplikacji)
  started_at, ended_at (nullable = aktualna rola)
  -- źródło timeline'u ról zarządowych i sekcyjnych; scope 'project' = rola właścicielska
  -- projektu (Product Owner) przypisana do project_id

project (src/db/schema/projects.ts)
  id, name, slug (unique)
  status: enum('active','completed','suspended'), visibility: enum('internal','public')
  production_url, drive_folder_url, project_card_drive_url
  report_drive_url (zapisywane tylko przy statusie 'completed')
  github_project_node_id, github_project_number, github_project_title, github_project_url
  readme_auto_update (Faza 8)
  started_at, ended_at
  leaderboard_limit (domyślnie 5), leaderboard_include_external, leaderboard_include_bots
  created_at, updated_at

team (src/db/schema/projects.ts)
  id, project_id -> project.id
  name                    -- zespół GitHuba i rolę Discorda wskazują reguły dostępu (access_rule)

team_member (src/db/schema/projects.ts)
  id, team_id -> team.id, member_id -> member.id
  role_definition_id -> role_definition.id (scope 'project_team', pilnowane w aplikacji)
  joined_at, left_at (nullable)
```

Uwagi:

- Role zarządu i sekcji są w `role_assignment` + `role_definition`; role zarządowe są przypięte do kadencji (`board_term_id`, patrz Faza 3).
- Role w zespołach projektowych to `team_member.role_definition_id` (definicje ze scope `project_team`), z historią `joined_at`/`left_at`.
- Uprawnienia nie są kodowane w rolach na sztywno — role dostają grupy uprawnień (Faza 3).
- Dane ToPWR pobiera `getUniversityInfoOptions()` (`src/lib/integrations/topwr.ts`) z `/api/v1/departments?fieldsOfStudy=true`, cache Next.js `revalidate: 86400`, tag `topwr-university-info`.

### Uprawnienia (autoryzacja) — `src/lib/permissions.ts`

- `getMemberPermissions(memberId)` (opakowane w React `cache`) zwraca `{ memberId, grants: Set<"resource:action">, leadProjectIds }`:
  - `grants` — z aktywnych `role_assignment` (bez `project_id`; role zarządowe tylko z aktywnej kadencji w `board_settings`) → `role_definition_permission_group` → `permission_grant`,
  - `leadProjectIds` — projekty, w których członek ma aktywny `team_member` z rolą mającą grant `project_team:lead`, oraz projekty z aktywną rolą scope `project` z tym grantem.
- `can(permissions, resource, action)`, `canManageProject(permissions, projectId)` (`projects:write` albo lider projektu), `canEditOwnProfile(permissions, memberId)`, `filterNavItems(permissions, items)` (nawigacja w `src/components/app-nav-items.ts` z `requiredGrant`).
- Server actions i strony bramkują zapis tymi funkcjami; właściciel profilu edytuje tylko sociale i dane studiów.
- Sesja → członek: `getSessionUser`, `getSessionAuthIdentity`, `getCurrentMember` (`src/lib/current-member.ts`) — najpierw `member.user_id`, potem dopasowanie po e-mailu z `member_email`, a dla USOS po numerze indeksu (`studentNumber` → `member.student_index`), po czym `user_id` zostaje zapisany.

### Strony / trasy (App Router)

- `/login` — Solvro Auth (OIDC), USOS; w trybie deweloperskim także `/login/email` (e-mail/hasło).
- `/` — strona startowa z kafelkami nawigacji filtrowanymi przez `filterNavItems`.
- `/members` — lista członków (filtry, polskie statusy).
- `/members/new` — formularz onboardingu (`member-form.tsx`, RHF + zod + shadcn), z checkboxami wysyłki zaproszeń GitHub/Discord.
- `/members/import` — import przyjętych z rekrutacji (Faza 4); `/members/import/legacy` — import historycznego arkusza CSV/TSV (patrz niżej).
- `/members/[id]` — profil: dane, aktywność GitHub, timeline projektów (`team_member`), historia ról (`role_assignment`), notatki HR tylko dla zarządu.
- `/members/[id]/edit` — edycja: pełna dla `members:write`, ograniczona dla właściciela profilu. Nikt nie zmienia niczego u osoby z wyższymi uprawnieniami (najwyższa ranga roli, także z nadchodzącej kadencji): danych, ról w zarządzie i sekcjach, powiązanych kont ani jej samej nie usunie (`assertNotHigherMember`, `src/lib/roles/hierarchy.ts`). Sekcji, w której taka osoba ma rolę, też nie usunie. Powiązanie konta innej osobie wymaga dodatkowo możliwości nadania wszystkich jej ról (`assertCanLinkAccounts`); wyjątkiem jest akceptacja prośby o powiązanie, bo tam osoba sama potwierdziła konto logowaniem, więc wystarczy, że nie ma wyższych uprawnień. Role projektowe i składy zespołów tego nie dotyczą.
- `/members/[id]/activity` — aktywność GitHub członka z filtrem projektu (`?project=`) i stronicowaniem po stronie serwera (`?page=`, `getMemberActivityPage`). Profil pokazuje w „Projektach" także role projektowe (np. Product Owner). Ranking kontrybutorów stosuje filtry „spoza listy" i „boty" w zapytaniu, przed limitem; bot to login kończący się na `[bot]`.
- `/sections`, `/sections/[id]`, `/sections/[id]/edit`.
- `/projects`, `/projects/new`, `/projects/[id]`, `/projects/[id]/edit`, `/projects/[id]/activity`, `/projects/[id]/repos/[repoId]`.

Server actions (`src/actions/`):

- `members.ts`: `createMember`, `updateMember`, `deleteMember`, `previewLegacyMemberImport`, `commitLegacyMemberImport`, `analyzeRecruitmentImport`, `commitRecruitmentImport` (Faza 4),
- `sections.ts`: `createSection`, `updateSection`, `deleteSection`,
- `roles.ts`: `assignRole`, `endRoleAssignment`, `createRoleDefinition`, `updateRoleDefinition`, `deleteRoleDefinition`,
- `projects.ts`: `createProject`, `updateProject`, `deleteProject`, `createTeam`, `updateTeamName`, `deleteTeam`, `addTeamMember`, `assignProjectMemberToTeam`, `updateTeamMemberDetails`, `removeTeamMember`, `updateTeamRepositories`, `assignRepoToTeam`, `syncProjectActivity`, `addProjectStatusEntry`, `deleteProjectStatusEntry`,
- `auth.ts`: `signOutAction`.

### Import członków z arkusza (migracja, od Fazy 4 jako legacy)

- `/members/import/legacy` → `legacy-member-import-form.tsx`: wybór typu arkusza (`active`/`new`/`inactive`/`honorary` — status wynika z zakładki) + plik CSV/TSV (`parseDelimitedText`, `src/lib/csv.ts`, separator wykrywany automatycznie).
- `parseMemberImportFile` (`src/lib/member-import/legacy.ts`) mapuje stałe nagłówki historycznego arkusza (`Imię`, `Nazwisko`, `Index`, `Mail`, `Github`, `Messenger`, …) i zbiera resztę kolumn jako linie notatek HR.
- `previewLegacyMemberImport` zwraca edytowalny podgląd (duplikaty po indeksie/e-mailu, podpowiedź rodzica po nazwisku), `commitLegacyMemberImport` tworzy członków (przez `createMemberRecord`), brakujące sekcje (tworzone automatycznie) i role „członek sekcji"; **nie wysyła** zaproszeń. Logika w `previewLegacyImport` / `commitLegacyImport` (`src/lib/member-import/legacy.ts`).

### Automatyzacje onboardingu — `src/lib/onboarding.ts`

`runOnboardingAutomations()` wołane po utworzeniu członka (`createMember`, import rekrutacji) robi już tylko jedno: **no-op** `addToMailingGroup()` — „grupka", do podpięcia po ustaleniu celu integracji.

Zaproszenia i dostępy na platformach (GitHub, Discord, Dysk) nie dzieją się automatycznie: wynikają z potwierdzanego diffu zmiany (`src/lib/access/`, Fazy 5–7). Dawne `src/lib/team-sync.ts` usunięto.

---

## Faza 2 — GitHub: aktywność, repozytoria, ranking ✅ zrobione

Webhooki zamiast pollingu w cronie:

```
project_repository (src/db/schema/github.ts)
  id, project_id -> project.id, github_repo_full_name (unique), github_repo_id, added_at

team_repository (src/db/schema/github.ts)
  id, team_id -> team.id, project_repository_id -> project_repository.id (unique para)
  permission: enum('pull','triage','push','maintain'), domyślnie 'push'

github_activity_event (src/db/schema/github.ts)
  id, project_repository_id, project_id (zdenormalizowane), member_id (nullable)
  github_login (nullable), author_name, author_email (nullable), type: enum('commit','pull_request','issue')
  external_id (SHA / numer PR/issue), occurred_at, url, title (nullable)
  unique(project_repository_id, type, external_id)
```

- `POST /api/v1/webhooks/github` — odbiornik GitHub App (`push`, `pull_request` opened, `issues` opened; od Fazy 6 także zdarzenia organizacji, zespołów, repozytoriów i instalacji), weryfikacja HMAC SHA-256 (`GITHUB_WEBHOOK_SECRET`). Główne źródło danych.
- Backfill REST (`src/lib/integrations/github-activity.ts`): `syncRepositories` / `syncProjectRepositoryActivity`, uruchamiany przyciskiem „Synchronizuj aktywność" na stronie projektu (`syncProjectActivity`, zarząd/liderzy), a także sam po zapisaniu projektu z repozytoriami i po powiązaniu repozytorium w ustawieniach.
- `reattributeActivityForMember(memberId, githubUsername)` — przypisuje wcześniejsze zdarzenia do członka po ustawieniu/zmianie loginu GitHub.
- Filtrowanie botów: `isBotLogin` (login kończący się na `[bot]`); tytuł zastępczy: `fallbackActivityTitle`.
- Heatmapa/timeline: `getMemberDailyActivity`, `getProjectDailyActivity` (zakresy dat w `src/lib/activity-range.ts`), komponenty `contribution-heatmap.tsx`, `activity-timeline.tsx`, `activity-trend-chart.tsx`.
- Ranking kontrybutorów per projekt — `getContributorRanking`, konfigurowalny per projekt (`leaderboard_limit`, `leaderboard_include_external`, `leaderboard_include_bots`).
- Wybór repozytoriów organizacji: `listOrgRepos` (cache, `clearOrgReposCache`); podpinanie: `linkRepoToProject`, `linkRepoToProjectAndTeam` (`src/actions/github.ts`), `updateTeamRepositories`, `assignRepoToTeam`.
- Strona repozytorium `/projects/[id]/repos/[repoId]` — otwarte issues/PR live z GitHub API (`listOpenIssuesAndPulls`) + `AssignIssuePicker` (link `github.com/.../issues/new?assignees=...`).
- Tablica GitHub Projects (v2) projektu: wybierana w formularzu projektu z otwartych tablic organizacji (`listOrgProjects`, GraphQL, cache 5 min; wymaga uprawnienia organizacji `Projects: read`), zapisywana w `project.github_project_*`. Strona projektu pokazuje link, a link do nowego issue dostaje `projects=<org>/<numer>`. Bez integracji lub uprawnienia pole wyjaśnia powód, a formularz działa dalej. API i MCP tylko odczytują `githubProjectUrl`.

---

## Faza 3 — Kadencje, uprawnienia, publiczne API, panel GitHub ✅ zrobione

Rzeczy dodane po Fazie 2, nieujęte w pierwotnym planie.

### Kadencje zarządu (`/boards`)

```
board_term (src/db/schema/boards.ts)
  id, name (unique), starts_at, ends_at, description, created_at, updated_at

board_settings (src/db/schema/boards.ts)
  id = 'singleton' (CHECK), active_board_term_id -> board_term.id (set null)
```

- Role zarządowe w `role_assignment` są przypięte do kadencji (`board_term_id`); uprawnienia zarządu daje tylko aktywna kadencja z `board_settings`.
- Akcje `src/actions/boards.ts`: `createBoardTerm`, `updateBoardTerm`, `setActiveBoardTerm`; komponenty w `src/components/boards/`.
- Skrypt `pnpm import:board-terms` (`scripts/import-board-terms.ts`, `--dry-run`) — import historycznych zarządów z Directusa (`cms.solvro.pl`).

### Grupy uprawnień (`/settings/roles`)

```
permission_group (src/db/schema/roles.ts)            id, name (unique), description
permission_grant (src/db/schema/roles.ts)            id, permission_group_id, resource, action  (unique trójka)
role_definition_permission_group (src/db/schema/roles.ts)  role_definition_id, permission_group_id (unique para)
```

- Katalog grantów w kodzie — `src/lib/permissions/catalog.ts` (`PERMISSION_RESOURCES`, `PERMISSION_MATRIX_COLUMNS`, `grantKey`, `isValidGrant`): `members`, `boards`, `sections`, `projects`, `roles`, `integrations`, `finances`, `meetings` (`read`/`write`), `knowledge:write` oraz `project_team:lead`. Kto ma które granty — tylko w bazie.
- Akcje `src/actions/permission-groups.ts`: `createPermissionGroup`, `updatePermissionGroup`, `deletePermissionGroup`, `setPermissionGrant`; UI: `roles-permissions-tabs.tsx`, `permission-matrix.tsx`, `permission-group-form.tsx`, `role-list.tsx`, `role-form.tsx` (`src/components/settings/`).

### API i MCP (`/api/v1`, `/settings/api-keys`)

```
api_key (src/db/schema/api-keys.ts)
  id, name, key_hash (sha256, unique), key_prefix, access (read | write), created_by_member_id
  request_count, last_used_at, created_at

api_key_endpoint_stat (src/db/schema/api-keys.ts)
  id, api_key_id, resource, request_count, last_used_at  (unique para klucz/zasób)

api_audit_event (src/db/schema/api-keys.ts)
  id, source (api | mcp), api_key_id, api_key_name, api_key_prefix, actor_member_id
  command, entity_type, entity_id, changed_fields, outcome (saved | rejected), error_code, created_at
```

- Klucze: `createApiKey`, `deleteApiKey` (`src/actions/api-keys.ts`), `generateApiKeySecret`, `hashApiKeySecret`, `getApiKeyDisplayPrefix` (`src/lib/api-keys.ts`); surowy klucz pokazywany tylko raz.
- Autoryzacja: `authenticateApiKey` (`src/lib/api/authenticate.ts`) — `Authorization: Bearer <klucz>`, zliczanie użyć per zasób.
- Odczyt (`GET`): `/api/v1/members[/id]`, `/api/v1/projects[/id]`, `/api/v1/sections[/id]`, `/api/v1/boards[/id]`, `/api/v1/boards/active`, `/api/v1/roles` (oraz `/api/v1/public/team`, Faza 8) — przez `listReadOnly` / `getReadOnly` (`src/lib/api/read-only.ts`; paginacja `page`/`pageSize` lub `limit`/`offset`, relacje przez `include`) z konfiguracjami `memberApiConfig`, `projectApiConfig`, `sectionApiConfig`, `boardApiConfig` (`src/lib/api/resources.ts`). E-maile i notatki HR nie są zwracane, poza `GET /members/:id` dla klucza `write`, którego właściciel ma `members:write` (patrz niżej). `endedAt` projektu znaczy coś tylko przy statusie `completed`.
- Zapis (`POST`, `PATCH`): komendy z `src/lib/api/commands/` (`WRITE_COMMANDS`) przez `handleCommand`. Klucz musi mieć dostęp `write` i działa z uprawnieniami osoby, która go utworzyła. Zmiany na platformach wymagają potwierdzenia (`runConfirmedChange`), a każda próba zapisu trafia do `api_audit_event`. Bez trwałego usuwania.
- MCP: `/api/v1/mcp` (`src/lib/mcp/`), te same komendy jako narzędzia oraz narzędzia odczytu oparte na `src/lib/api/queries/`. E-maile, numer indeksu, podany login Discord i notatki HR widzi tylko klucz `write`, którego właściciel ma `members:write`. E-maile i notatki HR ten sam klucz dostaje też w `GET /members/:id`.
- `GET /api/v1/commands` zwraca schematy treści wszystkich endpointów zapisu (`src/lib/api/rest-routes.ts`).

### Panel GitHub (`/settings/github`)

- Podsumowanie + podstrony: `/settings/github/repositories` (repozytoria organizacji bez projektu), `/settings/github/project-repos` (repozytoria projektów bez zespołu), `/settings/github/contributors` (kontrybutorzy spoza listy członków); komponenty w `src/components/github/`.

### Historia statusów projektu

- `project_status_history` (`projectStatus` w `src/db/schema/projects.ts`): id, project_id, status, created_at. `addProjectStatusEntry` dodaje wpis i zmienia `project.status` (przejście na `completed` ustawia `ended_at`, na `active` uzupełnia brakujące `started_at`); `deleteProjectStatusEntry` usuwa wpis.

### Migracje danych (skrypty)

- `pnpm import:directus-team` (`scripts/import-directus-team.ts`) — import członków (imię, opis, zdjęcie, sociale) z Directusa.
- `pnpm update:section-join-date` (`scripts/update-section-join-date.ts`, `--dry-run`, `--apply-all-sections`) — korekta dat dołączenia do sekcji po migracji.

---

## Faza 4 — Rekrutacja przez Eventownik ✅ zrobione

Import przyjętych kandydatów z **pliku XLSX eksportowanego z Eventownika** (wydarzenie rekrutacyjne) jako nowych członków — **główna ścieżka importu**. Dotychczasowy import historycznego arkusza CSV/TSV został jako legacy. Bez zmian po stronie Eventownika; bezpośrednie API to przyszłe rozszerzenie (4.2).

### Format źródłowy (eksport Eventownika v3)

- Backend `backend-eventownik-v3` (NestJS), eksport `GET /api/v3/events/:id/import-export/participants?format=xlsx`: jeden arkusz — `participantUuid`, `email`, potem **nazwy atrybutów formularza** w kolejności z formularza. Nazwy kolumn to pytania z formularza i **zmieniają się między edycjami** (duplikaty nazw dostają sufiks ` (uuid)`); wartości wielokrotne są łączone `"; "`, bloki (np. „Termin rozmowy") eksportowane jako UUID.
- Bieżąca rekrutacja: `Imię`, `Nazwisko`, `Indeks`, `Kierunek`, `Wydział` (`W1`…`W14` / `Inny`), `Rok i stopień` (`1 rok, I stopień`), 2 pytania otwarte, `Link do GitHub albo portfolio`, `Zadanie rekrutacyjne`, `Termin rozmowy`, `Wolne myśli`, `Facebook`, `GitHub`, `Discord`, `Sekcje`, `Wstępny wybór sekcji`, `Sekcja na rozmowę`, `Sekcja ostateczna`. Przyjęci = wiersze z niepustą `Sekcja ostateczna`.

### Model danych

```
member_recruitment (src/db/schema/recruitment.ts, migracja 0021_add_member_recruitment)
  id, member_id -> member.id (cascade)
  source: enum recruitment_source('eventownik')
  external_participant_id (participantUuid; null, gdy plik nie ma tej kolumny)
  edition (np. "Rekrutacja 2026Z")
  imported_at, imported_by_member_id -> member.id (set null)
  unique(source, external_participant_id)
```

Deduplikacja, „skąd przyszedł" (na profilu — później) i klucz przyszłej synchronizacji przez API. Zaimportowani członkowie dostają status `new`.

### Przepływ (`/members/import`, `src/components/members/import/`)

1. **Plik** (`import-upload-step.tsx`, RHF + zod `recruitmentUploadSchema`) — `.xlsx` albo `.csv` (≤ 5 MB), etykieta edycji, data dołączenia (domyślnie dziś w strefie Europe/Warsaw). Plik idzie w `FormData` do `analyzeRecruitmentImport`; parsowanie na serwerze (`readImportTable`, `src/lib/member-import/file.ts`: `read-excel-file/node`, liczby jako tekst, pierwszy arkusz). `experimental.serverActions.bodySizeLimit = "6mb"` w `next.config.ts` (limit pliku 5 MB + narzut multipart). Opcje ToPWR przez `getUniversityInfoOptionsOrEmpty` — gdy ToPWR nie odpowiada, strona pokazuje komunikat, a import działa bez wydziału i kierunku.
2. **Mapowanie kolumn** (`column-mapping-step.tsx`, `columnMappingFormSchema`) — pole HRownika → kolumna z pliku / „nie importuj", wstępnie wypełnione wykrytym mapowaniem z poziomem pewności. Wymagane: imię i nazwisko (dwie kolumny albo jedna) oraz e-mail; jedna kolumna może zasilać tylko jedno pole. Zmiana mapowania wysyła plik ponownie z nadpisanym mapowaniem (bezstanowo — plik zostaje w przeglądarce).
3. **Podgląd i korekta** (`import-preview-table.tsx`, `useFieldArray` + `recruitmentImportRowSchema`) — domyślnie tylko przyjęci, przełącznik „Pokaż wszystkich zgłoszonych". Per wiersz: „importuj", imię i nazwisko, e-mail + rodzaj, indeks, GitHub, Discord, Facebook, wydział (select z ToPWR), kierunek (combobox filtrowany po wydziale i stopniu), rok (`studyYearOptions`), sekcje (`MultiSelect` z istniejących sekcji), uwagi (ostrzeżenia z surową wartością, powód duplikatu). Wybór kierunku ustawia jego wydział, zmiana wydziału czyści niepasujący kierunek. Walidacja dotyczy tylko zaznaczonych wierszy i blokuje zatwierdzenie (z listą numerów wierszy, zgodnych z arkuszem — puste wiersze są liczone). Powrót do mapowania zachowuje poprawki, dopóki mapowanie się nie zmieni.
4. **Podsumowanie** (`import-summary.tsx`) — per wiersz: dodano (link do profilu) / pominięto duplikat / błąd.

`recruitment-import-wizard.tsx` prowadzi kroki. Na `/members/import` jest dyskretny link „Import starego arkusza (legacy)".

### Wykrywanie kolumn (`src/lib/member-import/columns.ts`)

- `normalizeHeader`: bez sufiksu ` (uuid)`, potem `normalizeForMatching` (lowercase, bez diakrytyków — NFD + `ł→l`, znaki nie-alfanumeryczne → spacja).
- `detectColumns`: każde pole ma reguły `{ pattern, score }` + wykluczenia (tabela poniżej); wynik kolumny = najlepsza reguła + 10 za dopasowanie całego nagłówka + 20, gdy ≥ 80% niepustych wartości ma oczekiwany kształt (`@`, `^\d{6}$`, UUID, `github.com`, `facebook.com`), a dla e-maila/indeksu/UUID −50, gdy pasuje < 20%. Przypisanie zachłanne od najwyższego wyniku (remis → kolumna bardziej na lewo), minimum 50; pewność: ≥ 100 wysoka, ≥ 75 średnia, niżej niska.

  | Pole              | Reguły (priorytet malejąco)                                 | Wykluczenia           |
  | ----------------- | ----------------------------------------------------------- | --------------------- |
  | `firstName`       | `^imie$`, `first ?name`                                     | `nazwisko`            |
  | `lastName`        | `^nazwisko$`, `last ?name`, `surname`                       |                       |
  | `fullName`        | `imie i nazwisko`, `full ?name`                             |                       |
  | `email`           | `^e ?mail$`, `e ?mail`                                      |                       |
  | `externalId`      | `participant ?uuid`, `^uuid$`                               |                       |
  | `studentIndex`    | `^(nr )?indeks`, `indeks`, `index`, `album`                 |                       |
  | `studyDepartment` | `wydzial`, `faculty`                                        |                       |
  | `studyField`      | `kierunek`, `field of study`                                |                       |
  | `studyYear`       | `rok i stopien`, `^rok`, `stopien`                          | `rozmow`              |
  | `githubUsername`  | `^github$`, `github`                                        | `portfolio`           |
  | `githubPortfolio` | `portfolio` (GitHub tylko z linku do github.com)            |                       |
  | `discordId`       | `discord`                                                   |                       |
  | `facebookUrl`     | `facebook`, `^fb$`, `messenger`                             |                       |
  | `sections`        | `sekcja ostateczn`, `sekcj.* (przyjet\|final)`, `^sekcje?$` | `wstepn`, `na rozmow` |

- **Nic poza tymi polami nie trafia do bazy** — odpowiedzi otwarte, zadanie, termin rozmowy, wolne myśli i wstępne sekcje nie mają pola docelowego, więc nie da się ich zaimportować nawet ręcznym mapowaniem; notatki HR nie są wypełniane z pliku.
- Na prawdziwym eksporcie (122 zgłoszenia, 21 kolumn) wszystkie 13 pól jest wykrywanych z wysoką pewnością, a liczba przyjętych (46) zgadza się z niepustą `Sekcja ostateczna`.

### Normalizacja i dopasowanie (`normalize.ts`, `matching.ts` — czyste funkcje)

- E-mail: lowercase + walidacja zod; `@student.pwr.edu.pl` / `@pwr.edu.pl` → `login`, inne → `notification`.
- Indeks: tylko `^\d{6}$`, inaczej puste + ostrzeżenie.
- GitHub: username z linku `github.com/…` albo goły login (`@` zdejmowane); fallback na kolumnę portfolio tylko dla linku do github.com. `extractGithubUsername` jest wspólny z legacy.
- Discord: `discord(app).com/users/<id>` → `<id>`; inne linki (np. zaproszenia `discord.gg`) → puste + ostrzeżenie; poza tym nazwa bez `@`.
- Facebook: pierwszy link `http(s)://` z odpowiedzi, inaczej puste + ostrzeżenie.
- Rok: `(\d)\s*rok…(I{1,2})\s*stopie` → `I…IV inżynierski` / `I–II magisterski`, „doktor…" → `doktorat`; reszta → puste + ostrzeżenie.
- Listy: split na `;` i `,`, nigdy na `/` (`AI/ML`, `UI/UX Design`).
- Wydział: kod `W1`…`W14` → `department.value` z ToPWR (pełna nazwa jak w formularzu członka; `getUniversityInfoOptions` zwraca teraz `code` wydziału i `name` kierunku); `Inny` → puste bez ostrzeżenia.
- Kierunek: w obrębie wydziału i stopnia (z roku): równość znormalizowanych nazw (bez nawiasów, warianty „w języku angielskim / po angielsku / w j. ang." ujednolicone), potem jedyny najbardziej podobny kandydat z podobieństwem `1 − odległość Levenshteina / dłuższa długość` ≥ 0,85. Skróty („IST") i niejednoznaczne → puste + ostrzeżenie.
- Sekcje: tylko **istniejące** sekcje, po znormalizowanej nazwie bez spacji + grupy aliasów (`AI/ML`↔`AI`/`ML`, `Project Management`↔`PM`, `UI/UX Design`↔`UI/UX`, `Promotion`↔`Promocja`/`Marketing`); niedopasowane → ostrzeżenie. **Import nigdy nie tworzy sekcji.**

### Duplikaty

- Wiersz jest duplikatem, gdy istnieje członek z tym samym `external_participant_id` (Eventownik), e-mailem z `member_email`, indeksem albo loginem GitHub (bez rozróżniania wielkości liter), albo gdy ta sama osoba jest wcześniej w pliku jako przyjęta. Duplikat ma `include = false`, powód w uwagach i nie da się go zaznaczyć; przy zatwierdzeniu duplikaty są sprawdzane ponownie i pomijane — nikt nie jest nadpisywany, ponowne wgranie eksportu jest bezpieczne.

### Zatwierdzenie i automatyzacje

- `createMemberRecord(tx, input)` (`src/lib/members/create-member.ts`) — jedyna ścieżka tworzenia członka (`createMember`, import rekrutacji, import legacy): `member`, notatka HR, `member_email`, role, `reattributeActivityForMember`; `getSectionMemberRole` obok.
- `commitRecruitmentRows` tworzy każdy wiersz w osobnej transakcji (członek + `member_email` + rola „członek" sekcji od daty dołączenia + `member_recruitment`); błąd wiersza nie cofa pozostałych, wynik per wiersz (`created` / `skipped_duplicate` / `error`). Wydział i kierunek są sprawdzane względem ToPWR (kierunek zawsze z własnym wydziałem) — niezgodny wiersz kończy się błędem wiersza.
- Wiersz ma `onboarding: { githubInvite, discordInvite }` (domyślnie `false`, UI ich jeszcze nie pokazuje); po utworzeniu członka (poza transakcją wiersza) wołane jest `runOnboardingAutomations` z tymi flagami, a jego wynik jest w wyniku wiersza. Włączenie auto-zaproszeń = dwie kolumny checkboxów w podglądzie; docelowo (Fazy 5–7) zgoda na sugerowane akcje dostępów.

### Akcje i uprawnienia

- `src/actions/members.ts`: `analyzeRecruitmentImport(formData)` i `commitRecruitmentImport(input)` — cienkie wrappery (sesja → członek, ToPWR) nad `analyzeRecruitmentFile` / `commitRecruitmentRows` (`src/lib/member-import/recruitment.ts`), które same autoryzują (`assertCan(…, "members", "write", …)`, `src/lib/permissions.ts`) i walidują wejście zodem. Oczekiwane błędy (zły plik, brak wierszy, złe mapowanie, nieprawidłowe dane) wracają jako `{ ok: false, error }` (komunikaty z wyjątków są w produkcji ukrywane), brak uprawnień rzuca wyjątek.
- Legacy: `previewLegacyMemberImport` / `commitLegacyMemberImport` nad `previewLegacyImport` / `commitLegacyImport`; strona `/members/import/legacy` z ostrzeżeniem „Import historycznego arkusza członków — tylko do migracji danych".

### Testy i środowisko lokalne

- `compose.yaml` — Postgres 17 (jak w CI), healthcheck, port hosta `POSTGRES_PORT` (domyślnie 5432); opis w README.
- Vitest (`vitest.config.ts`, `pnpm test`): `tests/unit` (tabele wejście → wynik dla wykrywania kolumn, normalizacji i dopasowań ToPWR/sekcji) i `tests/integration` (prawdziwy Postgres: syntetyczny XLSX → analiza → zatwierdzenie → stan bazy; ponowny import, błąd wiersza, ręczne mapowanie, złe pliki, uprawnienia, regresja legacy). Testy integracyjne tworzą na serwerze z `TEST_DATABASE_URL` jednorazową bazę (migracje + seed) i usuwają ją po przebiegu; w CI krok „Run tests" na istniejącym serwisie Postgres.
- Syntetyczny eksport (`tests/fixtures/eventownik-export.ts`) ma układ kolumn prawdziwego eksportu i zmyślone osoby; prawdziwe eksporty trzymamy wyłącznie w ignorowanym `data/member-imports/`.

### 4.2 — przyszłość: bezpośrednie API Eventownika

- Stan na 2026-12-23 ([backend-eventownik-v3](https://github.com/Solvro/backend-eventownik-v3), gałęzie `develop` i `main`): **nie ma kluczy API, kont serwisowych ani webhooków**. Jest tylko logowanie administratora: JWT ([`jwt.strategy.ts`](https://github.com/Solvro/backend-eventownik-v3/blob/develop/src/auth/jwt.strategy.ts), czas życia z `JWT_EXPIRES_IN`) i rotowany refresh token w ciasteczku (`REFRESH_TOKEN_TTL_DAYS`). Eksport uczestników wymaga uprawnienia `MANAGE_PARTICIPANT` do wydarzenia ([kontroler](https://github.com/Solvro/backend-eventownik-v3/blob/develop/src/import-export/import-export.controller.ts)).
- Wymaga więc zmian w Eventowniku (klucze API / webhooki). Po ich wprowadzeniu: wybór wydarzenia w ustawieniach + synchronizacja uczestników zamiast uploadu pliku. Wiersze podglądu, normalizacja, mapowanie sekcji/ToPWR, deduplikacja (`member_recruitment.external_participant_id`) i commit zostają bez zmian — zmienia się tylko źródło tabeli (atrybuty z API zamiast nagłówków XLSX).

## Wspólny fundament faz 5–7: dostępy, inwentarz kont i rozbieżności ✅ zrobione

Fazy 5–7 (Discord, GitHub, Dysk Google) realizują issue [#11](https://github.com/Solvro/web-hrownik/issues/11) „synchronizacja z Discordem, GitHubem i Google Drive" na jednym wspólnym mechanizmie, budowanym razem z Fazą 5 i reużywanym w 6 i 7.

### Zasady (z issue #11)

- **Baza HRownika jest źródłem prawdy** o tym, kto powinien mieć jaki dostęp. Z danych członka (status, sekcje, role, zespoły, projekty) liczony jest **stan oczekiwany**, a ze skanu platform — **stan faktyczny**.
- **Skan tylko wykrywa rozbieżności.** Każda rozbieżność pokazuje stan oczekiwany, stan faktyczny i sugerowane akcje. Zmiana dostępu wymaga potwierdzenia przez uprawnioną osobę.
- Potwierdzenie może być częścią operacji w HRowniku. Discord korzysta z podglądu i domyślnie zaznaczonego pola przed zapisem, zgodnie z Fazą 5. Usunięcie członka również pokazuje wybór dostępów do odebrania.
- **Inwentarz kont spoza HRownika**: skan każdej platformy zbiera wszystkie konta (członkowie serwera Discord, członkowie i zaproszenia organizacji GitHub, członkowie zespołów, uprawnienia na dysku), a konta niepowiązane z żadnym członkiem są osobną kategorią rozbieżności.

### Stan obecny

- Silnik jest w `src/lib/access/`, z providerami `discord`, `github` i `google_drive`. Co komu się należy, mówią reguły `access_rule`; kolumny z wolnym tekstem (`github_team_slug`, `discord_role_id`, `member.discord_id`) i `src/lib/team-sync.ts` usunięto. Dawne slugi zespołów czekają na zmapowanie w `github_legacy_team_slug`.
- Żadna zmiana na platformie nie dzieje się bez potwierdzonego diffu; błędy operacji są w historii i przy operacji (`access_event`, `access_operation`).
- `github_external_contributor` wchłonął inwentarz `external_account`.
- Poniższy model to plan; w kodzie doszły m.in. `access_target`, `access_operation_batch`, `access_operation` i `access_link_request`.
- Dialog usuwania członka ma jedno pole na platformę, nie osobne na każdy dostęp.

### Model danych (`src/db/schema/access.ts`)

```
access_rule              -- „kto" → „co"
  id, provider: enum('discord','github','google_drive')
  subject_type: enum('member_status','section','role_definition','team','project','project_leads')
  subject_id (nullable), statuses: member_status[] (dla subject_type = 'member_status')
  target_kind: enum('discord_guild','discord_role','github_org','github_team','github_repo','drive')
  target_id, target_label (nazwa z cache)
  access_level (nullable) -- github_team: 'member'|'maintainer'; drive: 'reader'|'commenter'|'writer'|'fileOrganizer'|'organizer'
  created_at, created_by_member_id

external_account         -- inwentarz kont na platformach; konto z member_id = tożsamość członka
  id, provider: enum('discord','github','google')
  external_id     -- Discord snowflake / GitHub numeric user id / adres e-mail Google
  handle, display_name
  member_id (nullable, on delete set null)
  disposition: enum('linked','unmatched','ignored')
  link_source (nullable): enum('oauth','manual','matched') -- połączone przez członka / wpisane przez zarząd / dopasowane przez HRownika
  ignore_reason (nullable) -- np. „bot", „konto organizacyjne", „zewnętrzny kontrybutor"
  first_seen_at, last_seen_at
  unique(provider, external_id), unique(member_id, provider)

external_membership      -- migawka faktycznego stanu z ostatniego skanu
  id, external_account_id, target_kind, target_id
  state: enum('member','invited','invite_failed','collaborator')
  access_level (nullable), external_ref (nullable) -- permissionId Dysku / id zaproszenia GitHub
  seen_at
  unique(external_account_id, target_kind, target_id)

access_exception         -- świadome odstępstwo („zostaw ten dostęp", „nie nadawaj")
  id, external_account_id, member_id lub grantee_target_id (zespół GitHuba), target_kind, target_id
  kind: enum('keep','skip'), reason, created_by_member_id, created_at, expires_at (nullable)

access_scan
  id, provider, started_at, finished_at, error (nullable), stats (jsonb)

access_event             -- log wykonanych akcji (audyt)
  id, provider, action ('invite','add','remove','set_level','link','ignore',...)
  target_kind, target_id, external_account_id (nullable), member_id (nullable)
  subject_snapshot (jsonb — imię/nick/handle, żeby log był czytelny po usunięciu członka)
  result ('ok','error'), detail, triggered_by_member_id, created_at
```

- Migracja: niepuste `github_team_slug` / `discord_role_id` z `team` i `role_definition` → kandydaci na `access_rule`, weryfikowani dla danej platformy przed wycofaniem kolumn; `member.github_username` → `external_account` po weryfikacji u dostawcy; `member.discord_id` → kandydat na powiązanie według Fazy 5; `github_external_contributor` → `external_account` z `disposition: 'ignored'`, `ignore_reason: 'zewnętrzny kontrybutor'`.
- `member.github_username` zostaje jako pole profilu i do atrybucji aktywności (Faza 2); `member.discord_id` zostaje usunięte na rzecz `external_account`.

### Rozbieżności (`src/lib/access/discrepancies.ts`)

`getDiscrepancies({ provider?, memberId? })` porównuje stan oczekiwany (z `access_rule` + dane członka) z `external_membership` i zwraca listę typów:

| Typ                                | Przykład                                                            | Sugerowane akcje                                                                        |
| ---------------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `missing_access`                   | aktywny członek nie jest w zespole GitHub „KN Solvro"               | „Dodaj", „Zostaw tak" (→ `access_exception` `skip`)                                     |
| `extra_access`                     | nieaktywny członek nadal w „KN Solvro" / na serwerze Discord        | „Usuń", „Zostaw" (→ `access_exception` `keep`)                                          |
| `level_mismatch`                   | lider projektu jest `member`, a nie `maintainer` zespołu            | „Zmień poziom"                                                                          |
| `missing_identity`                 | członek powinien być na Discordzie, ale nie ma powiązanego konta    | „Wyślij link zaproszenia", „Powiąż ręcznie", „Poproś o połączenie konta"                |
| `pending_invite` / `invite_failed` | zaproszenie do organizacji GitHub wygasło                           | „Wyślij ponownie", „Anuluj"                                                             |
| `unknown_account`                  | konto na serwerze / w organizacji / na dysku bez członka w HRowniku | „Powiąż z członkiem…", „Ignoruj (bot / konto organizacyjne / gość)", „Usuń z platformy" |

- Rozbieżności liczone są na żądanie z bazy (szybko, bez API); świeżość zależy od ostatniego skanu, pokazywanego obok („stan z 12 min temu", przycisk „Skanuj teraz").
- Akcje wykonuje `src/actions/access.ts` (`applyAccessActions(actions[])`) — po każdej akcji aktualizacja `external_membership` + wpis w `access_event`; błąd zostaje przy rozbieżności z treścią błędu.
- Zasada „nic automatycznie" obejmuje też konta nieznane: HRownik niczego nie usuwa sam z platform.

### Silnik (`src/lib/access/`)

- `expected.ts` — `getExpectedAccess(memberId)`: aktywne `role_assignment` (role zarządowe tylko z aktywnej kadencji, jak w `getMemberPermissions`), aktywne `team_member`, projekty zespołów, status → lista `{ targetKind, targetId, accessLevel, reasons[] }` (powody do UI, np. „status: aktywny", „sekcja Backend").
- `providers/{discord,github,google-drive}.ts` — wspólny interfejs `AccessProvider`: `isConfigured()`, `getHealth()` (uprawnienia bota/aplikacji/konta serwisowego), `listTargets(kind)` (do pickerów), `scan()` (pełny inwentarz → `external_account` + `external_membership`), `execute(action)`.
- `scan.ts` — `runAccessScan(provider)`; wywoływane przyciskiem „Skanuj teraz", po każdej wykonanej akcji (zakres jednej osoby) i okresowo przez `POST /api/v1/cron/access-scan` (`Authorization: Bearer ${CRON_SECRET}`, zewnętrzny scheduler — hosting cron albo GitHub Actions `schedule`). Skan tylko odświeża stan i raport — **nie wykonuje akcji**.
- Dopasowywanie nieznanych kont (`match.ts`): Discord po nazwie/nicku vs `full_name`, GitHub po loginie vs `member.github_username`, Google po e-mailu vs `member_email` → propozycje „Powiąż z X?" w rozbieżności `unknown_account`.

### Usuwanie członka (`deleteMember`)

- Dialog „Usuń członka" ładuje z `external_membership` wszystkie faktyczne dostępy powiązanych kont i pokazuje je jako zaznaczone akcje: „usuń z organizacji GitHub", „usuń z serwera Discord", „usuń z dysku współdzielonego", „usuń z zespołów …" — każdą można odznaczyć.
- Potwierdzenie określa, które dostępy odebrać. Wynik każdej operacji widnieje w audycie z `subject_snapshot`. Szczegóły obsługi błędów Discorda opisuje Faza 5.
- Konta, z których nie usunięto dostępu, zostają w `external_account` z `member_id = null`, `disposition: 'unmatched'` — więc trafiają do rozbieżności `unknown_account`, zamiast zniknąć z pola widzenia.

### Cykl życia członka → sugerowane akcje

Domyślne reguły, zgodne z tabelą z issue #11 (HRownik ich nie zakłada sam, tylko proponuje — patrz „Domknięcie luk synchronizacji"):

| Platforma   | utworzenie członka                                  | usunięcie członka                             | status → nieaktywny                           | status → aktywny                                   | status → inny niż aktywny                       |
| ----------- | --------------------------------------------------- | --------------------------------------------- | --------------------------------------------- | -------------------------------------------------- | ----------------------------------------------- |
| GitHub      | dodanie do organizacji Solvro                       | usunięcie z organizacji (w dialogu usuwania)  | usunięcie z organizacji                       | dodanie do zespołu „KN Solvro"                     | usunięcie z zespołu „KN Solvro"                 |
| Discord     | zaproszenie dla uprawnionego członka                | usunięcie z serwera z uwzględnieniem wyjątków | usunięcie z serwera z uwzględnieniem wyjątków | zaproszenie, jeśli brakuje członkostwa na serwerze | wyliczenie ról z mapowań i uprawnień do serwera |
| Dysk Google | dodanie konta studenckiego do dysku współdzielonego | usunięcie z dysku (w dialogu usuwania)        | usunięcie z dysku                             | —                                                  | —                                               |

Odpowiadające reguły: `member_status ≠ inactive` → `github_org`, `drive` (dysk współdzielony koła); `member_status = active` → `github_team` „KN Solvro". Dostęp Discorda i konfigurację ról określa Faza 5.

- Akcje zmieniające stan oczekiwany (`createMember`, `updateMember` ze zmianą statusu, `deleteMember`, `assignRole`, `endRoleAssignment`, `addTeamMember`, `assignProjectMemberToTeam`, `updateTeamMemberDetails`, `removeTeamMember`, `deleteTeam`, zmiany przypisań repozytoriów, zmiany `access_rule`, import z Fazy 4) mają dwa etapy: podgląd liczy diff stanu oczekiwanego przed i po operacji dla dotkniętych członków, a zapis przyjmuje zatwierdzony diff z polami „Zastosuj zmiany także na …" (domyślnie zaznaczonymi) dla każdej platformy. Szczegóły: Faza 5 (Discord) i Faza 6 (GitHub); Faza 7 przyjmuje ten sam przepływ.
- UI: wspólny `AccessDiffPanel` z sekcją dla każdej platformy. Odznaczone i nieudane operacje pozostają rozbieżnościami widocznymi na profilu i w ustawieniach.

### Domknięcie luk synchronizacji ✅ zrobione ([#213](https://github.com/Solvro/web-hrownik/issues/213))

- **Reguły domyślne jako propozycje** (`default-rules.ts`): „Reguły dostępu" (Discord) i „Zespoły → Mapowania" (GitHub) pokazują brakujące reguły z przyciskiem „Dodaj", a przegląd platformy linkuje do nich. Dodanie idzie zwykłą akcją zapisu reguły (uprawnienia, podgląd, audyt). Propozycji nie ma, gdy dla celu istnieje reguła statusów albo gdy zarząd ją usunął (ślad `rule.delete` w audycie). Zmiana celu istniejącej reguły nie zostawia takiego śladu, więc stary cel wróci jako propozycja.
- **Zmiana aktywnej kadencji** ma ten sam podgląd i potwierdzenie co zmiana roli (`previewActiveBoardTerm` / `setActiveBoardTerm`); bez zmian na platformach zapisuje się od razu.
- **Konta spoza HRownika** to tylko konta obecne na platformie (członkostwo, zaproszenie, współpraca z zewnątrz widziana w ostatnim pełnym skanie). Pozostałe zostają w bazie. Aktywny wyjątek konta jest widoczny z powodem.
- **Reguły** oznaczają cele usunięte na platformie i role Discorda, którymi bot nie może zarządzać; pod regułami Discorda jest przegląd wszystkich ról serwera (tylko do odczytu).
- **Historia** zapisuje pominięcie niepotrzebnej operacji (`operation.skip`) i jej anulowanie (`operation.cancel`).
- ID konta podawane przy powiązywaniu musi być snowflake'iem (Discord) albo liczbą (GitHub).
- **Stary skan**: operację zatwierdzoną na starej migawce wolno wykonać, bo dostawcy przed zapisem czytają stan z platformy. Wyjątkiem było anulowanie zaproszenia GitHub po zapisanym ID; gdy ID brakuje albo jest nieaktualne, sprawdzane jest teraz bieżące członkostwo.

### Uprawnienia

- Nowy zasób w `src/lib/permissions/catalog.ts`: `integrations` — `read` (rozbieżności, inwentarz, log) i `write` (reguły, wykonywanie akcji, skan, powiązywanie/ignorowanie kont). Grupa „Zarząd" dostaje oba w seedzie.
- Liderzy projektu (`canManageProject`) widzą rozbieżności dotyczące własnego projektu i zatwierdzają zmiany celów delegowanych temu projektowi. Cel (rola Discorda, zespół GitHuba) jest delegowany projektowi automatycznie, gdy wszystkie jego mapowania wskazują ten projekt lub jego zespoły, a zarząd nie wyłączył delegowania. Szczegóły i wyjątki: Faza 5 (Discord) i Faza 6 (GitHub).
- Każdy członek widzi własne dostępy. W MVP Discorda powiązania kont obsługuje zarząd.

### Wspólne UI (`src/components/access/`)

- **Nawigacja ustawień**: grupa „Integracje" → `/settings/discord`, `/settings/github` (rozszerzenie istniejącej strony), `/settings/google-drive`. Sekcje korzystają ze wspólnych komponentów, a układ sekcji Discord opisuje Faza 5:
  1. **Przegląd** — `IntegrationHealthCard` (konfiguracja, poprawność poświadczeń, konkretne brakujące uprawnienia), ostatni skan + „Skanuj teraz", liczniki rozbieżności per typ,
  2. **Rozbieżności** — `DiscrepancyTable` z filtrami (typ, osoba, cel), zaznaczaniem wielu wierszy i akcją zbiorczą „Wykonaj sugerowane"; każdy wiersz: osoba, stan oczekiwany vs faktyczny, powód („status: nieaktywny od 2026-03"), przyciski sugerowanych akcji,
  3. **Konta spoza HRownika** — `ExternalAccountsTable` (inwentarz `unknown_account` + `ignored`), z propozycjami dopasowań, „Powiąż z członkiem…" (combobox członków), „Ignoruj" (z powodem), „Usuń z platformy" (z potwierdzeniem),
  4. **Reguły** — `AccessRulesTable` „Kto → Co → Poziom" z edycją w `AccessRuleDialog` (RHF + zod),
  5. **Historia** — `AccessEventLog`.
- **Reguły edytowane też kontekstowo** (ten sam `AccessRuleDialog`, prefiltrowany): karta „Dostępy" na `/sections/[id]/edit`; sekcja „Dostępy" z pickerami w `role-form.tsx` zamiast pól tekstowych; ikony platform w wierszu zespołu na stronie projektu (kolor = stan, klik → popover z celem i „Zmień" / „Utwórz nowy").
- **Pickery celu** (`TargetCombobox`): lista ról / zespołów / dysków z API platformy (`listTargets`, cache Next.js z tagiem), wyszukiwanie, „Utwórz nowy…" tam, gdzie API pozwala. Żadnego wklejania ID.
- **Profil członka** — karta „Dostępy" (`MemberAccessCard`): per platforma powiązane konto (✓ połączone / wpisane ręcznie / brak) i lista celów z badge (`Ma dostęp`, `Zaproszony`, `Brakuje`, `Nadmiarowy`, `Wyjątek`) oraz powodem; sugerowane akcje inline; link do historii.
- **Lista członków** — filtr „Rozbieżności w dostępach" i ikona ostrzeżenia w wierszu; **pulpit** (`/`) — kafelek z liczbą otwartych rozbieżności dla osób z `integrations:read`.
- **Pierwsze logowanie nowego członka** — checklista „Dokończ onboarding": dołącz do Discorda z zaproszenia, połącz GitHub i zaakceptuj zaproszenie do organizacji, sprawdź adres studencki do Dysku.

### Łączenie kont

- Powiązanie konta integracji i logowanie do HRownika mają osobne uprawnienia oraz kryteria akceptacji. Samodzielne powiązanie i wymiana konta Discord pozostają poza MVP.
- Zarząd może powiązać konto ręcznie (z inwentarza albo wpisując handle, weryfikowany u platformy).

### Wskazówki dla członków ✅ zrobione

- **Członek `active` bez zespołu projektowego**: notatka informacyjna na profilu (dla `members:write` i właściciela profilu) oraz filtr „Bez zespołu projektowego” na liście członków (`members:write`). Zespoły ukończonych projektów nie liczą się, tak jak w regułach dostępów. Niczego nie zmienia: status, dostęp do serwera i sugerowane akcje zostają bez zmian (test).
- **Checklista pierwszego logowania** ma krok „Dołącz do serwera Discord”: znika, gdy powiązane konto jest na serwerze; bez konfiguracji Discorda krok się nie pokazuje. HRownik nie przechowuje linków zaproszeń, więc tekst odsyła do zarządu.
- **Karta „Dostępy”** linkuje do historii operacji danej platformy przefiltrowanej do osoby (`/settings/<platforma>/history?osoba=<id>`, `integrations:read`).
- **Wiersz zespołu na stronie projektu** ma obok chipa GitHuba chip roli Discorda (wspólny komponent `team-target-chip.tsx`, dane z `loadTeamTargetChips`). Roli nie da się stąd utworzyć, tylko wybrać lub odłączyć.
- **Dodawanie członka**: nazwa z Discorda jest sprawdzana w zeskanowanym inwentarzu. Dokładne dopasowanie nazwy użytkownika pokazuje konto (awatar, nazwy) do potwierdzenia i łączy je przy zapisie (wymaga `integrations:write`; podgląd nie proponuje wtedy zaproszenia). Bez dokładnego dopasowania widać do 5 podpowiedzi (początek nazwy, pseudonim, imię i nazwisko), bez powiązania. Poza zakresem: ten sam odnośnik per wiersz w imporcie rekrutacji, bo tabela podglądu jest już gęsta, a powiązanie wymagałoby osobnego zatwierdzania dla każdego wiersza.

## Faza 5 — Discord: serwer, role i rozbieżności ✅ zrobione

Faza realizuje [#213](https://github.com/Solvro/web-hrownik/issues/213) w ramach [#11](https://github.com/Solvro/web-hrownik/issues/11). Rola członka honorowego z [#216](https://github.com/Solvro/web-hrownik/issues/216) jest pierwszym przypadkiem akceptacyjnym. Ta faza określa docelowe potwierdzanie zaproszeń i ról Discorda opisanych w [koncepcji](FEATURES.md).

Stan: wdrożone (provider `src/lib/access/providers/discord.ts`, strony `/settings/discord/*`). W toku: edycja zbiorcza innych pól niż status i jej odpowiednik w API/MCP (niżej). Rozszerzenia bez wdrożenia: tworzenie ról i synchronizacja nicków.

### Źródło prawdy i obliczanie zmian

- **HRownik rozstrzyga o członkostwie, funkcjach i przypisaniach. Członkostwo na serwerze Discord i mapowane role odzwierciedlają stan oczekiwany wynikający z HRownika.** Ręczna zmiana na Discordzie może utworzyć rozbieżność. Zmienia wyłącznie odczytany stan Discorda.
- Status `active` ustala zarząd lub inna osoba z uprawnieniem do zmiany statusu. Brak aktywnego członkostwa w zespole projektowym przy statusie `active` pokazujemy w HRowniku jako informację o niespełnieniu nieformalnego oczekiwania. Informacja nie wpływa na status, uprawnienia do Discorda ani listę sugerowanych akcji.
- Dla każdego objętego zmianą członka serwer liczy pełny stan oczekiwany przed i po operacji. Uwzględnia status, wszystkie obowiązujące funkcje, sekcje, projekty, zespoły i wyjątki. Jeżeli kilka mapowań daje tę samą rolę, wystarczy jeden nadal obowiązujący powód, żeby zachować rolę. Odejście z ToPWR Frontend może odebrać rolę zespołu, ale pozostawia rolę ToPWR, jeśli członek nadal działa w innym zespole projektu.
- Podgląd operacji w HRowniku obejmuje zmiany wynikające z tej operacji. Wcześniejsze, niezwiązane rozbieżności są dostępne do osobnego przeglądu. Po stronie serwera ten sam mechanizm liczy rozbieżności po zmianie statusu, przypisania, mapowania lub po upływie daty obowiązywania.

### Potwierdzanie operacji i rozbieżności

- Utworzenie, edycja statusu, usunięcie członka, zmiana funkcji, sekcji, projektu lub zespołu oraz import i edycja zbiorcza pokazują wynikający z operacji diff przed zatwierdzeniem. Widać konto, serwer, role dodawane i odbierane oraz operacje zaproszenia i usunięcia z serwera. Operacje wymagające dołączenia do serwera lub powiązania konta mają widoczny warunek wstępny.
- Pole „Zastosuj zmiany także na Discordzie” jest domyślnie zaznaczone przy dostępnych, autoryzowanych operacjach. Zatwierdzenie obejmuje pokazany diff. Odznaczenie zapisuje zmianę w HRowniku, a rozbieżność pozostaje widoczna. Import i edycja zbiorcza pokazują wynik dla każdej osoby przed potwierdzeniem.
- Ostrzeżenia o braku członkostwa na serwerze lub różnicach w rolach są widoczne na liście i profilu członka, według wzorca ostrzeżenia o błędnym koncie GitHub. Szczegóły pokazują stan zaobserwowany, stan oczekiwany, powody i dokładny diff.
- Skan cykliczny i ręczny wyłącznie odświeża stan faktyczny i wykrywa rozbieżności. Skan nie wysyła zaproszeń, nie zmienia ról i nie usuwa z serwera. Zastosowanie diffu ponownie sprawdza uprawnienia wykonującego, link konta, aktualny stan oczekiwany i faktyczny. Gdy zmieni się zakres operacji lub konto docelowe, użytkownik zatwierdza nowy diff.
- Wynik każdej operacji trafia do audytu. Niepowodzenie na Discordzie pozostawia zmianę członkostwa w HRowniku i daje widoczny wynik do ponowienia. Przy usuwaniu członka zachowujemy dane potrzebne do ponowienia wcześniej zatwierdzonego sprzątania, także po usunięciu rekordu.
- Zrobione: edycja zbiorcza statusu ([#215](https://github.com/Solvro/web-hrownik/issues/215)). Na `/members` osoby z `members:write` zaznaczają wiersze (także wszystkich pasujących do filtrów) i zmieniają status maks. 100 osobom naraz. Zapis w HRowniku jest atomowy, z hierarchią ról jak przy edycji jednej osoby; diff i wyniki są pogrupowane po osobach. Otwarte: edycja zbiorcza innych pól niż status oraz odpowiednik w REST API i MCP.

### Serwer i delegowanie

- Poza wyjątkami jedynie członkowie o statusie `new`, `active` lub `honorary` są oczekiwani na serwerze. Dostęp dla nieaktywnych i kont spoza HRownika podlega przeglądowi z sugestią usunięcia. Brak dopasowania konta jest osobnym stanem do wyjaśnienia. Reaktywacja osoby nieobecnej na serwerze sugeruje zaproszenie.
- Boty są wyłączone z usuwania przez synchronizację. Lista wyjątków przechowuje ID konta i powód, np. konto opiekuna koła, dr. Sygi. Wyjątek chroni członkostwo na serwerze. Sam wpis nie daje roli z mapowania.
- Zarząd otrzymuje odrębne uprawnienie do konfiguracji mapowań, delegowania i listy wyjątków. Powiązanie i zmiana konta oraz usuwanie z serwera wymagają odpowiedniego uprawnienia zarządu.
- Lider projektu może wykonać zmianę wyłącznie dla roli Discorda delegowanej temu projektowi, zarówno w akcji HRownika, jak i przy korekcie rozbieżności. **Rola jest delegowana projektowi automatycznie**, gdy spełnia wszystkie warunki:
  - wszystkie mapowania roli wskazują ten projekt lub jego zespoły (np. rola „ToPWR Mobile" z mapowaniem na zespół Mobile projektu ToPWR). Rola z choćby jednym mapowaniem na status, funkcję organizacyjną, sekcję albo inny projekt jest rozliczana przez zarząd,
  - rola nie ma na Discordzie uprawnień administracyjnych: Administrator, Manage Roles, Manage Channels, Manage Server, Kick Members, Ban Members. Uprawnienia są odczytywane przy skanie, więc nadanie takiego uprawnienia roli na Discordzie wycofuje delegowanie od następnego skanu,
  - zarząd nie wyłączył delegowania tej roli (przełącznik „Nie deleguj" w macierzy mapowań).
- Serwer przy każdym zatwierdzeniu sprawdza projekt, aktualne mapowania i uprawnienia roli z ostatniej migawki oraz uprawnienia wykonującego. Macierz mapowań pokazuje przy każdej roli, czy i któremu projektowi jest delegowana, a jeśli nie jest, to dlaczego. Zmiana mapowania lub przełącznika delegowania wymaga uprawnienia do konfiguracji. Ta sama zasada obowiązuje zespoły GitHuba (Faza 6).

### Sekcja Discord w ustawieniach

- `/settings/discord` jest osobną sekcją nawigacji obok GitHuba. Strona przeglądu prowadzi do listy kont bez przypisania, macierzy mapowań ról, listy wyjątków, rozbieżności i historii operacji. Przegląd pokazuje stan konfiguracji oraz czas ostatniego pełnego skanu.
- Widok „Konta bez przypisania” działa jak wykrywanie rozbieżności w sekcji GitHub. Pokazuje **wszystkie konta obecne na serwerze bez powiązania z członkiem HRownika**, również boty i konta objęte wyjątkiem, z odpowiednim oznaczeniem. Zarząd może powiązać konto z członkiem, dodać je do wyjątków lub obejrzeć i zatwierdzić usunięcie konta, jeśli kwalifikuje się do usunięcia. Powiązanie usuwa konto z tej listy po aktualizacji stanu. Lista wyjątków pokazuje chronione konta i powody wpisów.

- Macierz pokazuje aktualną listę ról Discorda i tabelę skonfigurowanych mapowań. Mapowanie wskazuje istniejącą rolę po ID oraz status, funkcję organizacyjną, sekcję, projekt albo zespół projektu. Dotyczy to również statusu `honorary`. Pobranie listy odświeża nazwy, sygnalizuje usunięte role i pokazuje, którymi rolami bot może zarządzać. Uprawnienia przypisane roli na Discordzie nie wpływają na oczekiwane przypisanie w HRowniku. Role poza zakresem mapowań nie uczestniczą w korekcie ról.

### Powiązania kont obsługiwane przez zarząd

- Powiązanie zapisuje ID Discorda jako ciąg cyfr, z unikalnością po stronie konta i członka. Przy dodawaniu i importowaniu można wpisać nazwę. Serwer wyszukuje dokładną nazwę użytkownika w inwentarzu serwera Discord i pokazuje wynik do potwierdzenia przez uprawnioną osobę. Dopasowanie po prefiksie lub pseudonimie daje kandydatów do ręcznego sprawdzenia. Brak wyniku zachowuje rekord członka i widoczny stan braku powiązania. Surową wartość z migracji przechowujemy jako wskazówkę.
- Przy wymianie konta zarząd widzi diff starego i nowego konta, w tym usunięcie starego konta z serwera, o ile jest obecne i nie jest chronione wyjątkiem, oraz role lub zaproszenie dla nowego konta. Zatwierdzenie obejmuje pokazane operacje, których wyniki widać oddzielnie. Samodzielna edycja powiązania, w tym przez aktualne pole profilu, jest wyłączona również po stronie serwera. Samodzielne powiązanie, OAuth oraz bezpośrednie dołączanie przez `guilds.join` pozostają poza MVP.

### Wdrożenie i kryteria PR

Konfiguracja wykorzystuje `DISCORD_BOT_TOKEN`, `DISCORD_GUILD_ID`, `DISCORD_INVITE_CHANNEL_ID` i `CRON_SECRET`. Próby zapisu używają odrębnego serwera testowego. Tworzenie ról i synchronizacja nicków pozostają rozszerzeniami.

1. **Inwentarz, tożsamość i konfiguracja.** Skan paginuje członków po `after` i publikuje tylko pełną migawkę. Błąd częściowego skanu zachowuje ostatnią kompletną migawkę z informacją o jej wieku. Lista zawiera wszystkie niepowiązane konta. Boty i wyjątki są oznaczone, a powiązane konto znika z listy. Testy obejmują zmianę nazwy roli, usunięcie roli, kolizję powiązań, import bez dopasowania i odmowę samodzielnej edycji powiązania. Kontrola konfiguracji rozróżnia uprawnienia do skanu, zaproszeń, ról i usuwania osób.
2. **Diff, wykonanie i #216.** Testy obejmują już istniejącego członka honorowego, wejście i wyjście ze statusu, domyślnie zaznaczoną opcję i jej odznaczenie, kilka powodów jednej roli, ręczną zmianę na Discordzie, nieaktualny podgląd, częściowy błąd, automatyczne delegowanie roli projektu, odmowę dla lidera przy roli z mapowaniem spoza projektu, przy roli z uprawnieniem administracyjnym i przy wyłączonym delegowaniu. Obsługa `429` respektuje `retry_after`. Ponowienie dotyczy tylko nadal zasadnych operacji.
3. **Cykl członkostwa i wymiana konta przez zarząd.** Testy obejmują reaktywację, zaproszenie, usunięcie członka z częściowym błędem, wyjątki, projekty i zespoły, edycję zbiorczą oraz nieudaną i udaną wymianę konta. Członek `active` bez zespołu nadal kwalifikuje się do dostępu na serwerze, a informacja o braku zespołu nie generuje akcji. Wywołania bezpośredniej synchronizacji Discorda w `src/lib/team-sync.ts` przechodzą na potwierdzany przepływ. Ścieżka zespołów GitHuba działa do wdrożenia jej odpowiednika z Fazy 6 (PR 3), a zaproszenie do organizacji przy onboardingu do Fazy 6 (PR 2).

### Decyzje otwarte przed wdrożeniem

- **Mapowania projektów i sekcji.** Ustalić, czy projektową rolę Discorda daje bezpośrednie przypisanie, dowolny aktywny zespół lub obie ścieżki oraz które przypisania kwalifikują do roli sekcji. Uwzględnić daty przypisań i cykl projektu. Faza 10 przyjmuje, że zakończony projekt przestaje dawać dostęp. Są to reguły ról Discorda, niezależne od ustalanego przez człowieka statusu członka.
  - Rozstrzygnięte (`src/lib/access/facts.ts`): projekt to bezpośrednie przypisanie **albo** dowolny aktywny zespół; sekcję daje każde jej niezakończone przypisanie roli. Liczy się brak daty końca (API nie przyjmuje przyszłych dat). Projekt zakończony nie daje nic, zawieszony daje.
- **Usunięcie mapowania i wyjątki.** Wybrać, czy wycofanie mapowania prowadzi do osobno zatwierdzanego sprzątania, czy zostawia aktualnych posiadaczy. Ustalić, czy wprowadzić odrębne wyjątki dla ról i czy mają termin oraz powód.
  - Rozstrzygnięte: poprawiane są tylko cele, które mają choć jedną regułę (`src/lib/access/plan.ts`, `state.ts`). Usunięcie jednej z kilku reguł pokazuje odebranie w diffie do zatwierdzenia; po usunięciu ostatniej reguły obecni posiadacze zostają. Wyjątki (`keep`/`skip`) są per cel, z wymaganym powodem i opcjonalnym terminem (`access_exception`, `src/lib/schemas/access.ts`).
- **Zaproszenia i zamiana konta przez zarząd.** Ustalić ważność i ponawianie zaproszeń, obsługę ponownego dołączenia po usunięciu i kolejność operacji przy wymianie konta, w tym stan po błędzie częściowym. Zaproszenie jest krokiem oczekującym na obserwację właściwego konta.
  - Rozstrzygnięte (`providers/discord-execute.ts`, `executor.ts`): link ważny 7 dni, na jedno użycie, nie jest zapisywany ani ponawiany w tle; „Wyślij ponownie" robi to ręcznie. Po usunięciu z serwera skan znów pokazuje brak dostępu i proponuje zaproszenie. Przy wymianie konta każda operacja ma osobny wynik, nieudane zostają widoczne i są ponawiane.
  - Otwarte: czy przy wymianie wymusić kolejność „najpierw stare konto" (dziś jej nie ma).
- **Granica potwierdzenia.** Ustalić, czy usunięcie z serwera jest osobnym domyślnie zaznaczonym polem, jak zatwierdza się operacje masowe i jak pokazać wynik obejmujący jednocześnie role delegowane i zmiany wymagające udziału zarządu. Brak zgody przy zapisie pozostawia rozbieżność. Utworzenie trwałego wyjątku wymaga osobnej decyzji.
  - Rozstrzygnięte (`operations.ts`, `access-diff-panel.tsx`): jedno pole na platformę obejmuje też usunięcie z serwera; operacje wymagające zarządu są wyszarzone i nie wykonują się; zmiany zbiorcze i importy pokazują diff per osoba; bez zgody zostaje rozbieżność, a wyjątek dodaje się osobno.
- **Odporność i wdrożenie.** Ustalić maksymalny wiek danych dla zapisu, harmonogram skanu, zapobieganie konfliktom skanu z akcją, limity paczek, trwałość potwierdzonej operacji po awarii i zasady ponowienia. Przed włączeniem zapisu przejrzeć pierwszą migawkę, mapowania, listę wyjątków, nierozwiązane konta i hierarchię bota na serwerze testowym.
  - Rozstrzygnięte (`executor.ts`, `worker.ts`, `locks.ts`): skan i wykonanie mają blokadę per platforma; diff ma odcisk i nieaktualny jest odrzucany; operacje są zapisane trwale, ponawiane do 5 razy, przerwane wracają po 15 minutach, worker bierze do 50 paczek na przebieg. Harmonogram jest zewnętrzny (endpointy `/api/v1/cron/*`, przykład w README).
  - Otwarte: maksymalny wiek danych skanu dopuszczający zapis (dziś bez limitu). Przegląd pierwszej migawki przed zapisem to krok wdrożeniowy właściciela.
- **Prywatność i historia.** Ustalić szczegółową widoczność niepowiązanych kont, danych audytu, powodów spoza projektu i historycznych identyfikatorów oraz dostęp z API po migracji `member.discord_id`. Kody zaproszeń wymagają ograniczonego dostępu i pozostają poza audytem.
  - Rozstrzygnięte (`views.ts`, `src/lib/api/private-data.ts`): konta i historię widzi `integrations:read`, członek swoje dostępy, lider tylko cele delegowane jego projektom; kody zaproszeń nie trafiają do audytu; API nie ma ID Discorda, a wpisaną nazwę (`discord_handle_hint`) zwraca tylko MCP kluczowi do zapisu z `members:write`.
  - Otwarte: jak długo trzymać historię z identyfikatorami kont (dziś bez limitu).

## Faza 6 — GitHub: organizacja, zespoły, repozytoria i rozbieżności ✅ zrobione

Faza realizuje część GitHuba z [#11](https://github.com/Solvro/web-hrownik/issues/11) na wspólnym mechanizmie z Fazy 5 i stosuje ten sam przepływ: stan oczekiwany przed i po operacji, diff przed zapisem, domyślnie zaznaczone pole, skan wyłącznie wykrywający rozbieżności i audyt. Interfejs rozbudowuje istniejącą stronę `/settings/github`, a backend dodaje do obecnego klienta GitHub App inwentarz, mapowania i wykonawcę operacji. Zdarzenia aktywności z Fazy 2 zostają osobnym strumieniem danych i nie wpływają na dostępy.

Stan: wdrożone (provider `src/lib/access/providers/github.ts`, strony `/settings/github/*`). W toku: podgląd dostępów przy zmianie grantów roli (niżej) i archiwizacja repozytoriów zakończonych projektów.

### Stan widoków i sygnałów

- Zrobione: „Repozytoria projektów” z widokami „Bez zespołu” (domyślny), „Wszystkie repozytoria” i „Z rozbieżnościami”, z oczekiwanymi i faktycznymi uprawnieniami zespołów oraz dostępem poza zespołami; przegląd z osobnymi licznikami organizacji, zespołów i repozytoriów, a w rozbieżnościach filtr obszaru; webhook `team` aktualizuje migawkę uprawnień, gdy zdarzenie niesie flagi uprawnień (inaczej czeka na skan); ostrzeżenie o różnicach w zespołach na liście i profilu członka; pobranie dawnej aktywności po powiązaniu repozytorium z ustawień.
- Cofnięcie autoryzacji aplikacji (`github_app_authorization`) jest świadomie ignorowane: powiązanie po numerycznym ID zostaje.
- „Repozytoria bez projektu” nie pokazują uprawnień, bo zakres zarządzania obejmuje tylko repozytoria przypisane do projektów.

### Źródło prawdy i obliczanie zmian

- **HRownik rozstrzyga o członkostwie w organizacji, w zespołach GitHuba i o uprawnieniach zespołów do repozytoriów projektów. GitHub odzwierciedla stan oczekiwany wynikający z HRownika.** Ręczna zmiana na GitHubie, np. dodanie osoby do zespołu przez maintainera, tworzy rozbieżność. Zmienia wyłącznie odczytany stan GitHuba.
- Stan oczekiwany jest liczony z tych samych danych co w Fazie 5: status, funkcje (zarząd tylko z aktywnej kadencji), sekcje, aktywne `team_member`, role projektowe (`role_assignment` ze scope `project`), status projektu i wyjątki. Jeżeli kilka mapowań daje ten sam zespół, wystarczy jeden nadal obowiązujący powód, żeby członkostwo zostało. Przy różnych poziomach z kilku mapowań wygrywa najwyższy (`maintainer` > `member`).
- Domyślne reguły z #11:
  - organizacja: oczekiwani są członkowie o statusie `new`, `active` lub `honorary`; `inactive` i usunięcie członka dają sugestię usunięcia z organizacji,
  - zespół „KN Solvro": tylko status `active`; każdy inny status daje sugestię usunięcia z zespołu, a członek zostaje w organizacji,
  - zespoły projektów i sekcji wynikają z mapowań skonfigurowanych w HRowniku (niżej).
- Zakres zarządzania obejmuje tylko zmapowane cele: organizację, zespoły występujące w mapowaniach i uprawnienia zespołów do repozytoriów przypisanych do projektów (`project_repository`). Zespoły i repozytoria spoza mapowań są widoczne w inwentarzu, ale nie uczestniczą w korekcie. **Rola w organizacji (`owner`/`member`) jest poza zakresem**: HRownik nigdy nie zmienia roli organizacji, nie usuwa ownerów i nie liczy dla nich rozbieżności `extra_access`.
- Tożsamość to numeryczne ID użytkownika GitHuba, nie login. Login może się zmienić, a ID zostaje. `member.github_username` zostaje polem profilu, kluczem atrybucji aktywności i wskazówką do powiązania (patrz „Powiązania kont").

### Specyfika GitHuba w obliczaniu i wykonaniu

- **Zaproszenie zamiast dodania.** Do organizacji nie da się dodać osoby, można ją tylko zaprosić (`POST /orgs/{org}/invitations` z `invitee_id`). Zaproszenie wygasa po 7 dniach. Stany w inwentarzu: `member`, `invited` (z datą wygaśnięcia), `invite_failed` (z powodem z `failed_invitations`, np. wygaśnięcie albo wymóg 2FA). Członkostwo w organizacji jest obserwowane dopiero po akceptacji, więc diff pokazuje je jako krok oczekujący.
- **Dodanie do zespołu osoby spoza organizacji wysyła zaproszenie do organizacji** (`PUT /orgs/{org}/teams/{team}/memberships/{username}` zwraca `state: pending`). Diff pokazuje to jawnie jako „zaproszenie do organizacji + zespół X po akceptacji". Takie operacje są dopuszczalne tylko wtedy, gdy członek jest oczekiwany w organizacji, a ich wykonanie wymaga uprawnienia do zaproszeń do organizacji (patrz „Organizacja i delegowanie").
- **Zespoły zagnieżdżone dziedziczą uprawnienia rodzica.** Członek zespołu podrzędnego ma co najmniej uprawnienia zespołu nadrzędnego do repozytoriów, a REST `GET /teams/{team}/members` zwraca również członków zespołów podrzędnych. Skan czyta członkostwo bezpośrednie przez GraphQL (`members(membership: IMMEDIATE)`), a rozbieżności dotyczą tylko członkostwa bezpośredniego. Efektywne uprawnienie do repozytorium liczymy jako maksimum po łańcuchu rodziców.
- **Konwencja zespołów projektu**, uwzględniająca dziedziczenie:
  - `<slug-projektu>`: zespół nadrzędny, bez uprawnień do repozytoriów albo z `triage` (do ustalenia), służy do wzmianek `@Solvro/<slug>` i grupowania,
  - `<slug-projektu>-<zespół>`: zespoły podrzędne zespołów projektu z HRownika, domyślnie `push` do repozytoriów przypisanych w `team_repository`,
  - `<slug-projektu>-leads`: zespół podrzędny liderów (role z grantem `project_team:lead` i rola projektowa Product Ownera), domyślnie `maintain` do wszystkich repozytoriów projektu.
    Uprawnienie `admin` do repozytorium nigdy nie jest nadawane przez HRownik. Repozytoria już skonfigurowane inaczej nie są zmieniane bez diffu.
- **Poziom w zespole.** Domyślnie wszyscy są `member`. Rola `maintainer` w zespole GitHuba pozwala zarządzać jego składem z pominięciem HRownika, więc nadajemy ją tylko z mapowania, które jawnie ustawia poziom `maintainer`. Różnica poziomu to rozbieżność `level_mismatch`.
- **Współpracownicy repozytoriów.** Bezpośredni dostęp osób do repozytoriów (outside collaborators i członkowie organizacji dodani bezpośrednio do repo) trafia do inwentarza jako cel `github_repo`. W MVP jest to rozbieżność wyłącznie informacyjna („dostęp poza zespołami"), z akcjami „Usuń dostęp" i „Zostaw (wyjątek)". HRownik nie nadaje bezpośrednich dostępów do repozytoriów.

### Potwierdzanie operacji i rozbieżności

- Te same operacje co w Fazie 5 pokazują diff przed zatwierdzeniem: utworzenie członka, edycja statusu, usunięcie członka, zmiana funkcji, sekcji, projektu lub zespołu, import i edycja zbiorcza. Dla GitHuba dochodzą: przypisanie i odpięcie repozytorium projektu lub zespołu (`updateProject`, `updateTeamRepositories`, `assignRepoToTeam`, `linkRepoToProjectAndTeam`), zmiana poziomu uprawnień zespołu do repozytorium, utworzenie, zmiana nazwy i usunięcie projektu lub zespołu oraz zmiana statusu projektu na `completed`/`suspended`.
- Diff pokazuje konto (login, avatar, stan powiązania), zaproszenia i ich anulowanie, usunięcie z organizacji, zespoły dodawane i odbierane z poziomem, tworzone zespoły oraz zmiany uprawnień zespołów do repozytoriów (`repo: push → maintain`). Warunki wstępne są widoczne: brak powiązanego konta, oczekujące zaproszenie, zespół jeszcze nieutworzony.
- Pole **„Zastosuj zmiany także na GitHubie"** jest domyślnie zaznaczone przy dostępnych, autoryzowanych operacjach, na tej samej zasadzie co pole Discorda. Przy operacji dotyczącej obu platform jeden panel diffu (`AccessDiffPanel`, wspólny z Fazą 5) ma osobną sekcję i osobne pole dla każdej platformy. Odznaczenie zapisuje zmianę w HRowniku, a rozbieżność zostaje widoczna.
- Dzisiejszy checkbox „Wyślij zaproszenie do organizacji GitHub" w `member-form.tsx` zostaje zastąpiony sekcją GitHuba w panelu diffu. Import z Fazy 4 i edycja zbiorcza pokazują wynik dla każdej osoby.
- Zrobione: edycja zbiorcza statusu ([#215](https://github.com/Solvro/web-hrownik/issues/215)) korzysta z tego samego panelu diffu co Discord, z osobnym polem GitHuba (opis w Fazie 5).
- Ostrzeżenia na liście i profilu członka rozszerzają istniejący wzorzec błędnego loginu (wynik ostatniego pełnego skanu w `missingLogins`, filtr „GitHub" w `members-table.tsx`): nieistniejący login, login niezgodny z powiązanym kontem, brak w organizacji, oczekujące lub nieudane zaproszenie, różnice w zespołach.
- Skan cykliczny i ręczny wyłącznie odświeża stan faktyczny. Zastosowanie diffu ponownie sprawdza uprawnienia wykonującego, powiązanie konta, aktualny stan oczekiwany i faktyczny. Gdy zmieni się zakres operacji lub konto docelowe, użytkownik zatwierdza nowy diff.
- Wynik każdej operacji trafia do audytu (`access_event`). Niepowodzenie na GitHubie pozostawia zmianę w HRowniku i daje widoczny wynik do ponowienia. Przy usuwaniu członka zachowujemy numeryczne ID i login konta, żeby dało się ponowić zatwierdzone usunięcie z organizacji także po usunięciu rekordu.

| Typ rozbieżności (GitHub)          | Przykład                                                                        | Akcje                                                  |
| ---------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `missing_access` (`github_org`)    | aktywny członek nie jest w organizacji                                          | „Zaproś", „Zostaw tak" (wyjątek `skip`)                |
| `pending_invite` / `invite_failed` | zaproszenie wygasło albo nie spełniono wymogu 2FA                               | „Wyślij ponownie", „Anuluj zaproszenie"                |
| `extra_access` (`github_org`)      | nieaktywny członek nadal w organizacji                                          | „Usuń z organizacji", „Zostaw" (wyjątek `keep`)        |
| `missing_access` (`github_team`)   | członek zespołu „ToPWR Frontend" nie jest w `topwr-frontend`                    | „Dodaj do zespołu"                                     |
| `extra_access` (`github_team`)     | honorowy członek nadal w „KN Solvro"; osoba dodana ręcznie na GitHubie          | „Usuń z zespołu", „Zostaw" (wyjątek `keep`)            |
| `level_mismatch`                   | ręcznie nadany `maintainer` w zespole bez mapowania tego poziomu                | „Zmień poziom"                                         |
| `repo_permission_mismatch`         | `topwr-frontend` ma `admin` albo nie ma dostępu do repo przypisanego w HRowniku | „Ustaw uprawnienie", „Zostaw" (wyjątek)                |
| `direct_repo_access`               | outside collaborator z `write` do repo projektu                                 | „Usuń dostęp", „Zostaw" (wyjątek)                      |
| `missing_identity`                 | członek bez loginu albo z loginem, którego nie ma na GitHubie                   | „Powiąż ręcznie", „Poproś o połączenie konta"          |
| `unknown_account`                  | członek organizacji bez powiązanego członka HRownika                            | „Powiąż z członkiem…", „Ignoruj", „Usuń z organizacji" |

### Organizacja i delegowanie

- Zarząd otrzymuje odrębne uprawnienia: konfiguracja mapowań, delegowania i wyjątków; zaproszenia i usuwanie z organizacji; powiązania kont. Granty w `src/lib/permissions/catalog.ts` są wspólne z Fazą 5 (zasób `integrations`), a wykonanie operacji sprawdza dodatkowo platformę i cel.
- Zespoły zmapowane na projekt lub jego zespoły (`<slug>`, `<slug>-<zespół>`, `<slug>-leads`) i uprawnienia tych zespołów do repozytoriów projektu są **domyślnie delegowane temu projektowi**. Lider może zatwierdzić ich zmiany w akcjach projektu i przy korekcie rozbieżności. Zasada jest ta sama co dla ról Discorda w Fazie 5: zespół jest delegowany, gdy wszystkie jego mapowania wskazują ten projekt lub jego zespoły, a zarząd nie wyłączył delegowania („Nie deleguj" w macierzy mapowań). Odpowiednikiem warunku o uprawnieniach administracyjnych jest to, że HRownik nigdy nie nadaje zespołom uprawnienia `admin` do repozytoriów ani roli `maintainer` w zespole bez jawnego mapowania.
- Lider nie zaprasza do organizacji. Gdy dodanie do zespołu wymaga zaproszenia, panel diffu oznacza ten krok jako wymagający zarządu, a zapis zespołu w HRowniku przechodzi bez niego i zostawia rozbieżność widoczną dla zarządu. Zespół „KN Solvro", zespoły sekcji i zespoły współdzielone między projektami rozlicza zarząd.
- Wyjątki: konta botów i konta serwisowe (wykrywane po `type: "Bot"` i ręcznie), ownerzy organizacji (chronieni zawsze) i lista wyjątków z ID konta, celem, powodem i opcjonalną datą wygaśnięcia, np. opiekun koła albo zewnętrzny mentor projektu.

### Sekcja GitHub w ustawieniach (rozbudowa `/settings/github`)

- **Przegląd** (`/settings/github`): obecne kafelki (kontrybutorzy spoza listy, repozytoria bez projektu, repozytoria bez zespołu) zostają. Dochodzą: `IntegrationHealthCard` (instalacja aplikacji, uprawnienia, wybór repozytoriów), czas ostatniego pełnego skanu z „Skanuj teraz" oraz kafelki rozbieżności: organizacja, zespoły, repozytoria, konta bez przypisania.
- **Konta bez przypisania** (`/settings/github/accounts`): wszyscy członkowie organizacji, zaproszeni i outside collaborators bez powiązania z członkiem HRownika. Boty, ownerzy i wyjątki są oznaczone. Wiersz pokazuje login, avatar, rolę w organizacji, zespoły, datę dołączenia i propozycję dopasowania (login vs `member.github_username`). Akcje: „Powiąż z członkiem…", „Dodaj do wyjątków", „Usuń z organizacji" (z diffem).
- **Kontrybutorzy spoza listy** (`/settings/github/contributors`, istniejąca strona) dostają akcje „Powiąż z członkiem…" (ustawia `github_username`, powiązanie i ponowną atrybucję aktywności) oraz „Ignoruj" (zewnętrzny kontrybutor, bot). Spełnia to brakującą część #55. `github_external_contributor` zostaje wchłonięte przez `external_account`.
- **Zespoły i mapowania** (`/settings/github/teams`): drzewo zespołów organizacji z rodzicami, liczbą osób i repozytoriów, oznaczeniem zespołów usuniętych i niezmapowanych. Macierz mapowań: zespół (po numerycznym ID, slug i nazwa z cache) ↔ status, funkcja organizacyjna, sekcja, projekt, zespół projektu albo rola liderów projektu, z poziomem `member`/`maintainer` i delegowaniem. Akcje: „Utwórz zespół…" (z wyborem rodzica) i „Utwórz brakujące zespoły projektu" według konwencji.
- **Repozytoria** — rozbudowa istniejących `/settings/github/repositories` i `/settings/github/project-repos` (#148 dotyczy tego miejsca): kolumna oczekiwanych i faktycznych uprawnień zespołów, rozbieżności `repo_permission_mismatch` i `direct_repo_access`, filtr „z rozbieżnościami".
- **Rozbieżności** (`/settings/github/discrepancies`): `DiscrepancyTable` z filtrami typu, osoby, zespołu i repozytorium, zaznaczaniem wielu wierszy i zbiorczym zatwierdzeniem diffu.
- **Wyjątki** i **Historia** (`/settings/github/exceptions`, `/settings/github/history`): wspólne komponenty z Fazy 5.
- **Kontekstowo**: na stronie projektu wiersz zespołu w `team-panel.tsx` pokazuje chip zespołu GitHuba (stan kolorem, klik → popover „Zmień", „Utwórz", „Odłącz"), a przypisanie repozytorium do zespołu ma wybór poziomu (`pull`/`triage`/`push`/`maintain`, domyślnie `push`). `project-form.tsx` przy tworzeniu projektu pokazuje w diffie „Utwórz zespoły `<slug>` i `<slug>-leads`". Profil członka ma sekcję GitHuba w karcie „Dostępy". `role-form.tsx` zamiast pola tekstowego slugu dostaje picker zespołu w sekcji „Dostępy".

### Powiązania kont

- Powiązanie zapisuje numeryczne ID GitHuba w `external_account` (unikalne po stronie konta i członka) i aktualny login jako `handle`. Ręczne powiązanie przez zarząd: z inwentarza albo przez wpisanie loginu, który serwer rozwiązuje przez `GET /users/{login}` i pokazuje (avatar, nazwa, data utworzenia konta) do potwierdzenia.
- **Migracja**: istniejące `member.github_username` są rozwiązywane do ID w pierwszym skanie. Jednoznaczny wynik daje powiązanie z `link_source: 'matched'`, bez akcji na GitHubie. Login nieistniejący daje `missing_identity`. Dwa rekordy członków z tym samym loginem dają kolizję do rozstrzygnięcia przez zarząd.
- **Zmiana loginu na GitHubie**: skan albo webhook widzi to samo ID z nowym loginem, aktualizuje `handle` i proponuje aktualizację `member.github_username` z ponowną atrybucją (`reattributeActivityForMember`). Zmiana jest zapisywana w audycie i nie zmienia dostępów.
- **Zmiana loginu w HRowniku** na login innego konta jest wymianą konta: zarząd widzi diff starego i nowego konta (usunięcie starego konta z organizacji i zespołów, o ile nie jest chronione, oraz zaproszenie i zespoły dla nowego). Właściciel profilu nie może już zmieniać pola GitHub bez powiązania OAuth (blokada także po stronie serwera).
- **Samodzielne powiązanie przez OAuth** („Połącz GitHub" na profilu i w checkliście pierwszego logowania): przepływ user-to-server istniejącej GitHub App (`GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`), bez osobnej aplikacji OAuth, z minimalnym zakresem (tylko odczyt tożsamości). Alternatywnie dostawca GitHub w better-auth z `linkSocial`. W przeciwieństwie do Discorda OAuth dowodzi własności konta, więc jest częścią fazy (PR 4), a nie rozszerzeniem. Powiązanie innego konta niż obecny login uruchamia przepływ wymiany konta, który wymaga zatwierdzenia przez zarząd.

### Backend: inwentarz, webhooki i wykonanie

- **Health** (`getHealth()`): `GET /orgs/{org}/installation` zwraca uprawnienia i `repository_selection`. Kontrola rozróżnia możliwości: skan organizacji i zespołów (`Members: read`), zaproszenia, usuwanie i zespoły (`Members: write`), uprawnienia zespołów do repo i współpracownicy (`Administration` w repozytoriach), aktywność (`Contents`, `Issues`, `Pull requests`, `Metadata`: read). `repository_selection: selected` daje ostrzeżenie, bo repozytoria spoza instalacji są niewidoczne. UI pokazuje konkretne brakujące uprawnienia, a operacje wymagające braków są wyłączone. Przed włączeniem uprawnień repozytoriów do zapisu sprawdzić w dokumentacji minimalny zestaw i opisać ryzyko (`Administration: write` pozwala m.in. usuwać repozytoria).
- **Skan pełny** (`providers/github.ts → scan()`): członkowie organizacji z rolą, `invitations`, `failed_invitations`, `outside_collaborators`, zespoły z rodzicami, członkostwo bezpośrednie zespołów (GraphQL, paczkami), repozytoria zespołów z uprawnieniami, a dla repozytoriów projektów bezpośredni współpracownicy (`affiliation: direct`). Skan publikuje tylko kompletną migawkę. Błąd częściowy zachowuje poprzednią z informacją o jej wieku.
- **Webhooki** w istniejącym `/api/v1/webhooks/github` (subskrypcje do dodania w ustawieniach aplikacji): `organization` (member_added, member_removed, member_invited, renamed), `membership` (added, removed), `team` (created, deleted, edited, added_to_repository, removed_from_repository), `member` (collaborator added, removed, edited), `repository` (renamed, transferred, deleted, archived — wspólne z poprawkami Fazy 2) oraz `installation`/`installation_repositories`. Webhook nakłada zmianę na ostatnią migawkę z oznaczeniem `seen_via: 'webhook'`. Pełny skan okresowo uzgadnia stan, bo dostarczenia bywają gubione. Webhook nigdy nie wykonuje akcji.
- **Wykonawca** (`execute(action)`): operacje są wykonywane szeregowo z ponownym odczytem stanu przed każdą z nich, z obsługą primary i secondary rate limit (`403`/`429`, `retry-after`, `x-ratelimit-reset`) i idempotencją (zaproszenie już istnieje, osoba już w zespole). Zatwierdzony diff zapisuje się jako trwała paczka operacji, którą worker (`POST /api/v1/cron/access-worker`, `CRON_SECRET`) może dokończyć po awarii. Ten sam mechanizm obsługuje ponowienia Discorda.
- **Model danych**, dodatki do wspólnego fundamentu: `target_kind` += `github_repo`. `external_membership.state` += `collaborator`. Migawka zespołów `github_team_snapshot` (ID, slug, nazwa, `parent_id`, prywatność, `seen_at`) i uprawnień zespołów do repozytoriów `github_team_repo_permission` (ID zespołu, ID repo, uprawnienie, `seen_at`). `team_repository.permission` (enum `pull`/`triage`/`push`/`maintain`, domyślnie `push`) jako stan oczekiwany. `project_repository` dopasowywane po `github_repo_id`.
- **Wycofanie starego mechanizmu**: niepuste `team.github_team_slug` i `role_definition.github_team_slug` są rozwiązywane do ID zespołów i proponowane jako mapowania do przeglądu, po czym kolumny są usuwane. Bezpośrednie wywołania GitHuba w `grantTeamAccess`/`revokeTeamAccess` (`src/lib/team-sync.ts`) i `inviteMemberToOrg` w `runOnboardingAutomations` przechodzą na potwierdzany przepływ.

### Wdrożenie i kryteria PR

Konfiguracja wykorzystuje `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_ORG`, `GITHUB_WEBHOOK_SECRET`, `CRON_SECRET`, a w PR 4 `GITHUB_APP_CLIENT_ID`/`GITHUB_APP_CLIENT_SECRET`. Próby zapisu używają odrębnej organizacji testowej z osobną instalacją aplikacji. Testy jednostkowe obliczania diffu nie wymagają API (fixtures migawek). Testy integracyjne wykonawcy używają atrapy Octokit.

0. **Poprawki danych Fazy 2** (warunek wstępny): nazwa autora gita zapisywana jako login ([#242](https://github.com/Solvro/web-hrownik/issues/242)), spójna reguła liczenia commitów w webhooku i backfillu ([#243](https://github.com/Solvro/web-hrownik/issues/243)), dopasowanie loginów bez względu na wielkość liter ([#244](https://github.com/Solvro/web-hrownik/issues/244)), repozytoria po numerycznym ID i obsługa zdarzeń `repository` ([#245](https://github.com/Solvro/web-hrownik/issues/245)), martwa synchronizacja zespołów ([#246](https://github.com/Solvro/web-hrownik/issues/246) — do czasu PR 3 wystarczy ukryć pola slugu albo jawnie oznaczyć je jako nieaktywne), lista zespołów ([#148](https://github.com/Solvro/web-hrownik/issues/148)).
1. **Inwentarz, tożsamość i konfiguracja.** Health, pełny skan, webhooki aktualizujące migawkę, migracja `github_username` → `external_account`, strony „Konta bez przypisania" i akcje na „Kontrybutorach spoza listy", powiązanie ręczne przez zarząd, obsługa zmiany loginu. Testy obejmują zmianę loginu, kolizję loginów, nieistniejący login, zespoły zagnieżdżone (członkostwo bezpośrednie a odziedziczone), usunięty zespół, owners, boty, częściowy błąd skanu i `repository_selection: selected`.
2. **Organizacja i „KN Solvro": diff, wykonanie i cykl członkostwa.** Mapowania statusów, panel diffu w utworzeniu, edycji statusu, usunięciu, imporcie i edycji zbiorczej, zastąpienie checkboxa zaproszenia, zaproszenia (ponowienie, anulowanie, wygaśnięcie), usunięcie z organizacji, wyjątki, audyt, trwałe paczki i worker. Testy obejmują przejścia `new → active → honorary → inactive → active`, odznaczenie pola, oczekujące zaproszenie przy reaktywacji, 2FA, nieaktualny podgląd, ownera jako cel usunięcia, częściowy błąd przy usuwaniu członka i `429`/secondary rate limit.
3. **Zespoły projektów, sekcji i repozytoria.** Macierz mapowań, tworzenie zespołów według konwencji, chipy w `team-panel.tsx`, poziomy uprawnień w `team_repository`, rozbieżności repozytoriów i współpracowników, delegowanie liderom, przejście `team-sync.ts` na potwierdzany przepływ, zakończenie projektu. Testy obejmują kilka powodów jednego zespołu, odejście z zespołu projektu przy zachowaniu `<slug>`, dodanie do zespołu osoby spoza organizacji przez lidera (krok zarządu), dziedziczenie uprawnień rodzica, zmianę nazwy zespołu na GitHubie, odpięcie repozytorium i projekt `completed`.
4. **Samodzielne powiązanie przez OAuth i wymiana konta.** „Połącz GitHub", checklista pierwszego logowania, wymiana konta z diffem, blokada samodzielnej edycji loginu. Testy obejmują powiązanie tego samego i innego konta, konto już powiązane z kimś innym i cofnięcie autoryzacji aplikacji.

### Zespoły projektów i cykl życia projektu ✅ zrobione

- **Liderzy jako podmiot reguły** `project_leads` („Liderzy projektu"): role z grantem `project_team:lead` w aktywnym zespole projektu albo z zakresem `project` (Product Owner), bez projektów zakończonych. Zespół GitHuba z taką regułą dostaje oczekiwane `maintain` do wszystkich repozytoriów projektu (nigdy `admin`), a delegowanie i „Nie deleguj" działają jak dla reguł projektu.
- **Mapowanie** automatyczne (pole przy dodawaniu) obejmuje tylko zespół utworzony w tej samej chwili. Zespoły istniejące wcześniej mapują świadome „Przypisz liderów" i „Przypisz zespół" w narzędziu zespołów projektów, chyba że wskazują je już reguły innego projektu. Skan niczego sam nie mapuje. Nazwa zespołu „leads" jest zarezerwowana dla liderów.
- **Tworzenie zespołów przy dodawaniu** projektu i zespołu projektu: pole w kroku potwierdzenia, domyślnie zaznaczone, widoczne z `integrations:write`. Błąd GitHuba nie cofa zapisu. REST i MCP nie tworzą zespołów.
- **Zaproszenie do organizacji** przez dodanie do zespołu tylko dla osób, które jakaś reguła tam przewiduje; inaczej dodanie nie jest planowane, a bez reguły członkostwa w organizacji jest zablokowane z jednym komunikatem o brakującej regule.
- **Projekt zakończony**: oczekiwane najwyżej `pull`; różnica to zwykła rozbieżność ze zmianą uprawnienia albo „Zostaw" (wyjątek dla pary zespół–repozytorium, ważny, dopóki faktyczny i oczekiwany poziom się nie zmienią). Nic nie zmienia się samo.
- Otwarte: zmiana grantów roli (`project_team:lead`) nie ma podglądu dostępów, więc skutek widać dopiero w rozbieżnościach.

### Decyzje otwarte przed wdrożeniem

- **Członkowie `new` i `honorary` w organizacji.** #11 przewiduje organizację od utworzenia członka. Ustalić, czy `new` dostaje zaproszenie od razu, czy dopiero po pierwszym zespole projektu, oraz czy honorowi zostają w organizacji bezterminowo.
  - Rozstrzygnięte jako reguła domyślna do dodania (`providers/github.ts`): `new`, `active` i `honorary` → organizacja, więc zaproszenie przysługuje od utworzenia (gdy jest powiązane konto), a honorowi zostają bez terminu. Regułę można zmienić.
- **Uprawnienia zespołu nadrzędnego projektu** (`brak` czy `triage`) i domyślne uprawnienie zespołów podrzędnych (`push` czy `triage` dla zespołów nieprogramistycznych, np. UI/UX). Czy istniejące, ręcznie skonfigurowane zespoły zostają zaadoptowane jako mapowania, czy przebudowane według konwencji.
  - Rozstrzygnięte (`github-conventions.ts`, `github-project-teams.ts`): zespół nadrzędny nie ma uprawnień do repozytoriów; przypisanie repozytorium ma domyślnie `push` i można wybrać inny poziom. Istniejące zespoły nie są przebudowywane: mapuje je zarząd (lider nie), świadomie.
- **Zespoły sekcji.** Czy sekcje mają mieć zespoły GitHuba i czy mają dostęp do repozytoriów, czy tylko służą do wzmianek.
  - Częściowo: regułę sekcji można skierować na istniejący zespół; HRownik nie tworzy zespołów sekcji, a uprawnienia do repozytoriów ustawia tylko zespołom projektów.
  - Otwarte: czy sekcje mają mieć zespoły.
- **Zakończenie projektu.** Przyjęte domyślnie (do potwierdzenia): członkostwa z projektu przestają być oczekiwane, a żaden zespół nie powinien mieć do repozytoriów projektu więcej niż `pull`. Projekt zawieszony zachowuje uprawnienia. Otwarte zostaje, czy repozytoria archiwizować (osobna akcja w diffie zakończenia, Faza 10).
  - Rozstrzygnięte (`facts.ts`, `providers/github-repos.ts`): jak przyjęto, najwyżej `pull`; zawieszony zachowuje uprawnienia.
  - Otwarte: czy archiwizować repozytoria.
- **Współpracownicy repozytoriów.** Czy outside collaborators mają być w MVP tylko informacją, czy także celem mapowań (np. zewnętrzny klient projektu).
  - W MVP tylko informacja (`direct_repo_access`: usuń albo zostaw). Otwarte: czy mają być celem mapowań.
- **Odporność.** Harmonogram pełnego skanu (koszt GraphQL i REST przy liczbie repozytoriów organizacji), maksymalny wiek migawki dopuszczający zapis i zapobieganie konfliktom skanu z wykonaniem. Przed włączeniem zapisu przejrzeć pierwszą migawkę, wyniki migracji loginów, proponowane mapowania i listę kont bez przypisania na organizacji testowej, a potem na produkcyjnej w trybie tylko do odczytu.
  - Jak w Fazie 5: harmonogram zewnętrzny, blokada per platforma, trwałe operacje. Otwarte: maksymalny wiek migawki (dziś bez limitu); przegląd migawki i mapowań przed zapisem należy do właściciela.
- **Prywatność.** Widoczność kont bez przypisania i audytu dla liderów projektów oraz to, czy publiczne API ma zwracać powiązane ID GitHuba (dziś zwraca `githubUsername`).
  - Rozstrzygnięte: konta i audyt jak w Fazie 5; publiczne API zwraca `githubUsername`, nie numeryczne ID (`src/lib/api/resources.ts`).

### Pliki

- `src/lib/integrations/github.ts` (rozszerzony: `getInstallationHealth`, `listOrgMembers`, `listOrgInvitations`, `listFailedOrgInvitations`, `cancelOrgInvitation`, `removeOrgMember`, `listOutsideCollaborators`, `listOrgTeams`, `listTeamImmediateMembers` (GraphQL), `listTeamRepos`, `createOrgTeam`, `setTeamMembership`, `removeTeamMembership`, `setTeamRepoPermission`, `removeTeamRepo`, `listRepoDirectCollaborators`),
- `src/lib/access/providers/github.ts` (`scan`, `getHealth`, `listTargets`, `execute`), `src/lib/access/github-conventions.ts` (nazwy i drzewo zespołów projektu),
- obsługa zdarzeń `organization`, `membership`, `team`, `member`, `repository`, `installation*` w `src/app/api/v1/webhooks/github/route.ts` (rozbitym na handlery w `src/lib/integrations/github-webhooks/`),
- `src/app/(app)/settings/github/{accounts,teams,discrepancies,exceptions,history}/page.tsx`, komponenty w `src/components/github/` i wspólne w `src/components/access/`.

## Faza 7 — Dysk Google: dysk współdzielony i rozbieżności ✅ zrobione

Provider `google_drive` na wspólnym mechanizmie dostępów (bez migracji bazy — dyski to wiersze `access_target` rodzaju `drive`). Instrukcja dla właściciela jest w README („Google Drive").

### Konfiguracja

- Konto serwisowe Google Cloud z włączonym Drive API; env `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` (może być w jednej linii z `\n`). Biblioteka: `@googleapis/drive` + `google-auth-library`. Bez tych zmiennych integracja jest wyłączona i niewidoczna.
- **Bez domain-wide delegation**: konto serwisowe dodawane jako „Menedżer" każdego dysku. `/settings/google-drive` pokazuje adres konta z „Kopiuj" i instrukcją; `getHealth()` sprawdza logowanie i każdy dysk (`drives.get`).
- HRownik nie tworzy dysków — rejestruje istniejące po wklejeniu linku lub ID i sprawdzeniu, że jest ich Menedżerem. „Usuń z HRownika" kasuje reguły, wyjątki i zapamiętany stan tego dysku; na samym dysku nic się nie zmienia.

### Tożsamość (issue #11)

- Tożsamość to adres e-mail konta Google (małymi literami). Domyślnie HRownik sam wiąże z członkiem konto, które już jest na dysku pod jednym z jego e-maili, a w braku takiego — jego adres `@student.pwr.edu.pl` z `member_email`. Adresu odłączonego przez zarząd nie wiąże ponownie.
- Gdy członek nie ma adresu studenckiego, a ma numer indeksu, rozbieżność `missing_identity` proponuje `<indeks>@student.pwr.edu.pl` — zatwierdza zarząd (indeks członek edytuje sam, więc nie wiążemy go automatycznie).
- Zarząd może ustawić inny adres na profilu członka („Dostępy"); stary traci dostęp po zatwierdzeniu diffu.

### Dyski i dostępy

- Domyślna reguła dla każdego dysku (propozycja na `/settings/google-drive/mappings`, jak na innych platformach): status `new`, `active` lub `honorary` → `writer`. Można ją zmienić albo dodać inne reguły (`reader`, `commenter`, `writer`, `fileOrganizer`, `organizer`); `organizer` zatwierdza zawsze zarząd.
- Skan czyta wszystkie strony `permissions.list` każdego dysku; błąd jednego dysku unieważnia cały skan i zostaje poprzedni stan.
- Akcje: dodanie (z powiadomieniem e-mail od Google), usunięcie i zmiana poziomu, zawsze po zatwierdzonym diffie, z ponownym odczytem przed wykonaniem.
- HRownik nigdy nie usuwa ani nie obniża menedżerów dysku (`organizer`) i własnego konta. Dostęp grup, domen i „każdy z linkiem" tylko pokazuje.

### Poza zakresem (na później)

- „Połącz Google" (OAuth) do samodzielnego ustawienia adresu przez członka.
- Foldery i uprawnienia do pojedynczych plików; podpowiadanie reguł z `project.drive_folder_url`.
- Jeśli „grupka" z onboardingu okaże się Grupą Google, może zostać kolejną platformą w tym samym mechanizmie (wymaga Workspace + Admin SDK).

## Faza 8 — Publikowanie danych HRownika (README, `.github`, strona, docs) (po stronie HRownika zrobione)

**Zrobione po stronie HRownika (8.3 i 8.4):**

- `member.show_on_website` (domyślnie `false` dla wszystkich, także istniejących wierszy — nie ma pewnego znacznika osób z Directusa). Zgodę zaznacza członek w swoim profilu albo osoba z prawem edycji członka (też przez API). `pnpm import:directus-team --grant-consent` włącza ją osobom, które dopasuje; odmawia, gdy ktoś już ma zgodę (chyba że z `--force`).
- `GET /api/v1/public/team` (klucz API): aktywny zarząd, sekcje z obecnymi członkami i publiczne aktywne projekty z zespołami. Tylko osoby ze zgodą i o statusie innym niż `inactive`; pola z jawnej listy (`src/lib/publishing/public-team.ts`).
- Powiadomienia o zmianach (`src/lib/publishing/{triggers,notify}.ts`): `WEBSITE_REVALIDATE_URL` + `WEBSITE_REVALIDATE_SECRET` i `DOCS_REPOSITORY`, z debounce w pamięci procesu.

**Zrobione (8.1 i 8.2):**

- Silnik markerów (`src/lib/publishing/{markers,render,github-files,publications}.ts`): podmienia tylko treść między markerami, błędne markery zgłasza, pliku bez markerów nie dotyka. Commit przez Contents API z SHA blobu (jedna ponowna próba po 409), a przy chronionej gałęzi jeden PR z `hrownik/team-section`.
- Zgody: imię, nazwisko i role tylko dla `show_on_website`; pozostali z połączonym kontem GitHub widnieją jako login; reszta i osoby `inactive` są pomijane. Zakończony projekt ma dopisek.
- Karta „README" na stronie projektu (zarząd i liderzy): stan repozytoriów, podgląd diffu, publikacja i przełącznik „Aktualizuj automatycznie" (`project.readme_auto_update`, domyślnie wyłączony).
- `/settings/github/publishing` (`integrations:write`): profil organizacji w `.github` i `.github-private`, tylko ręcznie. Lista członków trafia wyłącznie do repozytorium, które GitHub w chwili publikacji zgłasza jako prywatne, i obejmuje wszystkich poza `inactive`.
- `publication_target`: ostatni commit/PR, błąd i czas na repozytorium, widoczność repozytorium i kto jest wymieniony w pliku.
- Publiczne repozytorium niepublicznego projektu pokazuje tylko osoby ze zgodą (nieznaną widoczność traktujemy jak publiczną).
- Wycofanie zgody, status `inactive` i usunięcie członka aktualizują wcześniej opublikowane sekcje także przy wyłączonej automatyce; nieudane usunięcie jest widoczne na stronie. Zmienione sekcje mają oznaczenie „Nieaktualne".

**Zostaje:** zmiany w repozytoriach strony i docs (8.3, 8.4), miejsce na zdjęcia po odejściu od Directusa i nadanie aplikacji GitHub uprawnień Contents oraz Pull requests (zapis). Commity HRownika pojawiają się w aktywności projektu jak commity innych botów.

Pozostała część issue #11 („Dodatkowe miejsca do synchronizacji") i issue [#63](https://github.com/Solvro/web-hrownik/issues/63). HRownik przestaje być kopią Directusa — staje się źródłem dla strony i dokumentacji. Dwa kierunki: **HRownik pcha** treść do repozytoriów, **strona i docs pobierają** dane z API HRownika.

### Publiczne dane i zgody

- Pole `member.show_on_website` (boolean, domyślnie `false` dla wszystkich; `pnpm import:directus-team` włącza je tylko z `--grant-consent`), edytowalne przez członka w profilu („Pokazuj mnie na stronie Solvro i w dokumentacji").
- Do publikacji tylko pola publiczne: `full_name`, `photo_url`, `bio`, sociale (`github_username`, `linkedin_url`, …), sekcje, role, zespoły projektów — nigdy e-maile, indeks, dane studiów, notatki HR.

### 8.1 README repozytoriów projektów (HRownik pcha — #63)

- Markery w README, dodawane przez kierownika projektu:
  ```md
  <!-- hrownik-team-section-start -->
  <!-- hrownik-team-section-end -->
  ```
- Silnik `src/lib/publishing/readme.ts`: dla repo z `project_repository` pobiera README (`GET /repos/{owner}/{repo}/readme`), podmienia treść między markerami na wygenerowaną tabelę/listę zespołu (zespoły, osoby, role, linki do GitHuba; kto i jak jest wymieniany, opisuje „Zrobione (8.1 i 8.2)"), commituje przez GitHub App (`PUT /repos/{owner}/{repo}/contents/{path}`, `docs: update team section [hrownik]`). Brak zmian → brak commita.
- Gdy gałąź domyślna jest chroniona → zamiast commita PR z gałęzi `hrownik/team-section`.
- Wyzwalanie: po zmianie składu zespołu (w `after()`, z debounce per projekt) i ręcznie przyciskiem. Na stronie projektu karta „README" z listą repo (markery znalezione / brak / ostatnia aktualizacja / błąd) i podglądem diffu przed ręcznym wypchnięciem; przełącznik per projekt „Aktualizuj automatycznie".
- Uprawnienie GitHub App: `Contents: Read & write`.

### 8.2 `Solvro/.github` i `Solvro/.github-private` (HRownik pcha)

- Ten sam silnik markerów, inne bloki: `<!-- hrownik-board-section-start/end -->` (aktualny zarząd), `<!-- hrownik-projects-section-start/end -->` (projekty publiczne, linki), `<!-- hrownik-members-section-start/end -->` (tylko w `.github-private`).
- Wyzwalanie: ręcznie z `/settings/github/publishing` (zakładka „Publikowanie" z listą miejsc, stanem i podglądem diffu). Automatycznie po zmianach tylko usuwane są osoby bez zgody, nieaktywne i usunięte.

### 8.3 Strona Solvro — `/team` (strona pobiera z HRownika)

- `web-solvro.pwr.edu.pl` (Next.js) dziś pobiera zespół z Directusa (`cms.solvro.pl`, GraphQL Zeus). Zmiana po stronie strony: dane zespołu z HRownika przez `/api/v1` z kluczem API (`/settings/api-keys`, klucz „Strona Solvro").
- Po stronie HRownika: endpoint `GET /api/v1/public/team` (zagregowany widok: aktualny zarząd, sekcje z członkami, tylko `show_on_website`, tylko pola publiczne), żeby strona nie składała danych z wielu zasobów.
- Odświeżanie: strona cache'uje (`revalidate`); HRownik po zmianach danych publicznych woła webhook rewalidacji strony (`WEBSITE_REVALIDATE_URL` + sekret) — opcjonalnie.
- Zdjęcia: `photo_url` dziś wskazuje na assety Directusa; docelowe przechowywanie zdjęć do ustalenia (otwarte pytanie).

### 8.4 Solvro Docs (docs pobierają z HRownika)

- `web-solvro-docs` (Astro Starlight) dziś przy buildzie pobiera osoby z Directusa (`getTeam`, `getPersonByName` w `src/components/TeamMembers.tsx`). Zmiana po stronie docs: te same komponenty pobierają dane z HRownika (`/api/v1/public/team`, `/api/v1/boards`, `/api/v1/sections`) z kluczem API w env buildu. Strony `solvro/Structure`, `solvro/IX_Board`, `solvro/poprzednie-zarzady/*` generowane z kadencji (`board_term`) zamiast ręcznie utrzymywanych list.
- Docs są statyczne, więc po zmianach (kadencje, role zarządowe, sekcje) HRownik wywołuje przebudowę: `repository_dispatch` do `Solvro/web-solvro-docs` przez GitHub App (workflow docs nasłuchuje `hrownik-data-changed`), z debounce.

### Pliki

- `src/lib/publishing/{markers,readme,org-profile,render}.ts`, `src/lib/publishing/triggers.ts` (`schedulePublishing(scope)`),
- `src/actions/publishing.ts` (`previewPublication`, `publishNow`, `setProjectReadmeAutoUpdate`),
- `src/app/api/v1/public/team/route.ts`, `src/components/publishing/**`,
- `publication_target` (miejsce, ostatni commit/PR, ostatni błąd, ostatnia aktualizacja) w `src/db/schema/publishing.ts`.

## Faza 9 — Szablony projektów i generowanie repo ✅ zrobione

- Zrobione: zarząd (`projects:write`) tworzy repozytorium w organizacji z poziomu strony projektu („Utwórz nowe repozytorium”, przycisk stoi w wierszu odnośników i repozytoriów projektu) i przy dodawaniu projektu (ten sam dialog, projekt zapisuje się pierwszy). Liderzy projektów przycisku nie widzą, a serwer odmawia im też bezpośrednio (`planNewRepository`).
- Katalog szablonów nie jest w HRowniku: to repozytoria organizacji oznaczone na GitHubie jako szablon (`is_template`, bez zarchiwizowanych), więc zarząd steruje nim na GitHubie (dziś Solvro/web-template i Solvro/ml-template-pytorch-research). Pokazujemy nazwę, opis i język. Lista jest pobierana dopiero po otwarciu dialogu (akcja z tym samym sprawdzeniem `projects:write`, stan wczytywania), więc strony projektów nie czekają na GitHuba; wybór „Puste repozytorium z plikiem README” jest zawsze dostępny, także gdy GitHub nie zwróci listy.
- Dialog: szablon, nazwa (domyślnie slug projektu; reguły GitHuba sprawdzane na serwerze; zajęta jest też nazwa, którą GitHub przekierowuje do przemianowanego lub przeniesionego repozytorium, z osobnym komunikatem z jego nową nazwą), opis (jedna linia: białe znaki i znaki sterujące są zwijane do spacji, więc podsumowanie pokazuje to, co zostanie wysłane), widoczność (prywatne dla projektu wewnętrznego, publiczne dla publicznego) i, przy istniejącym projekcie, zespoły z poziomem uprawnień. Przed utworzeniem pokazuje się podsumowanie („To zostanie utworzone”); publiczne repozytorium ma osobne ostrzeżenie.
- Wykonuje się dokładnie to, co potwierdzono: serwer liczy plan jeszcze raz (szablon, nazwa, widoczność, zespoły) i porównuje jego odcisk z potwierdzonym. Zmiana widoczności lub szablonu między podglądem a kliknięciem, albo szablon, który przestał nim być, kończy się odmową z prośbą o ponowny podgląd. Serwer sprawdza też, czy projekt jeszcze istnieje, zanim cokolwiek trafi do GitHuba. Przy dodawaniu projektu ta kontrola odbywa się przed zapisem projektu: jej porażka (zajęta nazwa, zmieniony plan, brak odpowiedzi GitHuba) odmawia zapisu i pokazuje pod sekcją repozytorium komunikat z możliwością „Popraw” albo „Usuń”, a wpisane dane projektu zostają. Ostrzeżenie o publicznym repozytorium wewnętrznego projektu jest w podsumowaniu i w ramce zebranego repozytorium (widoczność projektu można zmienić po potwierdzeniu).
- Wywołania: `POST /orgs/{org}/repos` (`auto_init`, README) albo `POST /repos/{template_owner}/{template_repo}/generate` (bez innych gałęzi). Obie mieszczą się w uprawnieniu Administration (zapis) aplikacji, które już jest wymagane (generowanie z szablonu czyta jeszcze szablon: Contents); README i karta zdrowia to mówią. Do GitHuba tylko tworzymy: HRownik nadal nigdy nie usuwa ani nie nadpisuje repozytoriów.
- GitHub kopiuje pliki z szablonu już po odpowiedzi, więc repozytorium przez chwilę może być puste. Po utworzeniu nie czytamy go ponownie: używamy id i nazwy z odpowiedzi, a pobranie aktywności (w tle) błąd tylko zapisuje w logu.
- Po utworzeniu repozytorium jest podłączone do projektu po numerycznym id (`project_repository`), zapisane w historii dostępu jak utworzone zespoły (`create_repository`, cel `github_repo`, kto, nazwa, widoczność, szablon). Uprawnienia zespołów idą zwykłą potwierdzaną ścieżką dostępu (`team_repository` + `previewAssignRepoToTeams`/`assignRepoToTeams`, jedno okno z różnicą), nie obok niej. Odmowa w tym oknie zostawia repozytorium utworzone i podłączone, bez uprawnień zespołów (komunikat). Liderzy dostają „maintain” z reguł projektu jak do tej pory.
- Błędy: jeśli GitHub utworzy repozytorium, a podłączenie się nie uda, komunikat podaje nazwę i link oraz odsyła do Ustawienia → GitHub → Repozytoria. To samo, z nazwą i adresem, mówi komunikat po błędzie, który nie dowodzi, że nic nie powstało (5xx, przerwane połączenie, limit czasu, inny 422), oraz po „już istnieje” zwróconym przez samo tworzenie; nic nie jest przejmowane automatycznie. Odmowy 400/401/403/404 dowodzą, że nic nie powstało. Komunikaty zleconych przez nas odmów z linkiem są pokazywane w całości (`describeActionError`). Przy nowym projekcie ten komunikat trafia do uwag. Powtórny submit nie tworzy drugiego repozytorium (blokada w procesie, a potem nazwa jest po prostu zajęta). Przy nowym projekcie błąd GitHuba zostawia zapisany projekt z komunikatem.
- Bez migracji: nie potrzeba trwałego stanu, bo unikalność gwarantuje GitHub (nazwa) i indeks `project_repository`.
- Przyjęte domyślne: wszystko wyżej, w tym brak własnego katalogu szablonów w bazie i widoczność „wewnętrzna” (internal) niedostępna.
- Otwarte: przy nowym projekcie nie ma jeszcze zespołów, więc ich uprawnienia do nowego repozytorium nadaje się potem przy repozytorium; nadawanie liderom „maintain” na świeżo utworzonym repozytorium w tej samej chwili zostaje przy zwykłych rozbieżnościach (Faza 6). Instalacja aplikacji musi obejmować wszystkie repozytoria organizacji, inaczej aplikacja nie zobaczy nowego.

## Faza 10 — Zakończenie projektu (procedura i sprawozdanie zrobione)

- Zrobione: pole `project.report_drive_url` (edytowalne przy statusie `completed`), `ended_at` ustawiane przy zmianie statusu na `completed`, historia statusów w `project_status_history`.
- Zrobione: procedura zakończenia w `project_closing` (`src/lib/projects/closing.ts`). Startuje przy każdej zmianie statusu na `completed` (formularz, historia statusów, API/MCP); projekty zakończone wcześniej lub dodane jako historyczne uruchamia się ręcznie. Kroki: dokument w folderze na Dysku, link w HRowniku (z `report_drive_url`), uzupełnienie, przekazanie zarządowi; liderzy wykonują kroki, `projects:write` przyjmuje albo odsyła z komentarzem do kroku 3. Ponowne otwarcie ukrywa procedurę bez utraty danych.
- Zrobione: zadanie „Wypełnij sprawozdanie projektu" jako issue w repozytorium `GITHUB_REPORTS_REPOSITORY`, przypisane do liderów z loginem GitHub i opcjonalnie dodane do tablicy `GITHUB_REPORTS_PROJECT_NUMBER`. Powstaje tylko na życzenie (pole w formularzu przy kończeniu albo przycisk na stronie projektu), najwyżej raz, błąd GitHuba nie blokuje zakończenia; po przyjęciu sprawozdania issue jest zamykane (`src/lib/projects/report-task.ts`).
- Otwarte: przypomnienia o zaległych sprawozdaniach i zbiorczy widok procedur.
- Po zakończeniu projektu: zespoły przestają dawać dostęp, więc ich role Discord, zespoły GitHub i dyski projektu pojawiają się jako rozbieżności (Fazy 5–7) z sugerowanymi akcjami: odebrać, zostawić (wyjątek) albo obniżyć do `reader`/archiwum; sekcja zespołu w README (Faza 8) dostaje oznaczenie „projekt zakończony".

## Faza 11 — Wiedza, finanse i spotkania zarządu ✅ zrobione

Celem tej fazy jest dalsze ograniczenie rozproszonych Exceli, dokumentów i notatek. HRownik ma stać się miejscem, w którym zarząd i kierownicy projektów utrzymują wiedzę operacyjną, budżety oraz historię spotkań/decyzji.

### 11.1 Knowledge management ✅ zrobione

- Baza wiedzy pod `/knowledge` (lista z wyszukiwaniem po tytule i treści, filtrami po tagu i projekcie, sortowaniem i stronicowaniem), `/knowledge/new`, `/knowledge/[slug]`, `/knowledge/[slug]/edit` oraz sekcja „Wiedza" na stronie projektu. Pozycja „Baza wiedzy" w menu dla każdego członka.
- Treść w Markdownie (`react-markdown` + `remark-gfm`) z podglądem w formularzu. Surowy HTML nie jest wykonywany, niebezpieczne adresy są usuwane.
- Wyszukiwanie ignoruje wielkość liter i polskie znaki (`translate`, bez rozszerzeń Postgresa).

Model danych (`src/db/schema/knowledge.ts`):

```
knowledge_article
  id, title, slug (unique), content
  visibility: enum('all_members','board','project_leads','project')
  project_id (nullable, fk -> project.id, cascade)
  author_member_id, last_editor_member_id (nullable, fk -> member.id, set null)
  created_at, updated_at
  check: visibility <> 'project' OR project_id IS NOT NULL

knowledge_tag
  id, name, slug (unique)

knowledge_article_tag
  article_id, tag_id (pk, cascade)
```

Widoczność (jeden wspólny warunek w `src/lib/knowledge/access.ts`; ukryty artykuł wygląda jak nieistniejący):

- `all_members` — każdy członek; `board` — tylko z `knowledge:write`; `project_leads` — liderzy dowolnego projektu; `project` — obecni członkowie zespołów projektu, osoby z rolą w projekcie i jego liderzy.
- `knowledge:write` (grupa „Zarząd") widzi, tworzy, edytuje i usuwa wszystko.
- Liderzy tworzą, edytują i usuwają artykuły przypięte do swoich projektów, poza tymi tylko dla zarządu; nie mogą ich odpiąć, przenieść do cudzego projektu ani ukryć dla zarządu.

Pozostałe decyzje: adres artykułu to tytuł plus losowa końcówka (numerowanie zdradzałoby istnienie ukrytych artykułów) i nie zmienia się po zmianie tytułu; tagi są wpisywane dowolnie, a filtry pokazują tylko tagi widocznych artykułów; zapis przestarzałego formularza jest odrzucany; historia to autor, ostatni edytujący i daty; usunięcie projektu usuwa jego artykuły (dialog o tym ostrzega).

Poza zakresem: historia wersji, załączniki i wgrywanie obrazów, API/MCP dla bazy wiedzy.

### 11.2 Finanse projektów i budżet organizacji ✅ zrobione

Zakres:

- Moduł zastępuje małe Excelki używane do budżetów, rozliczeń i planowania kosztów.
- Budżet organizacji obejmuje wpływy i wydatki całego koła, osobno na każdy rok kalendarzowy.
- Budżet projektu obejmuje wpływy i wydatki konkretnego projektu; powstaje razem z pierwszą pozycją.
- Każda pozycja rozróżnia plan i wykonanie: kwotę planowaną i rzeczywistą, datę planowaną i datę realizacji.
- Wpisy mają kategorię, opis, status i opcjonalny link (https) do faktury, potwierdzenia lub dokumentu na Drive.
- Widoki pokazują podsumowania liczone w SQL: planowane wpływy i wydatki, rzeczywiste wpływy i wydatki, różnicę względem planu, dostępne środki i nierozliczone pozycje. Odrzucone pozycje nigdy się nie liczą.

Model danych (`src/db/schema/budgets.ts`, migracja `0034_finances_budgets`):

```
budget
  id, name
  scope: enum('organization','project')
  project_id (nullable, unique, fk -> project.id, cascade)
  fiscal_year (nullable, unique)        -- rok kalendarzowy budżetu koła
  check: organization <=> fiscal_year bez project_id, project <=> project_id bez fiscal_year
  created_at, updated_at

budget_category
  id, name
  type: enum('income','expense')
  unique(type, name)

budget_entry
  id, budget_id -> budget.id (cascade)
  category_id -> budget_category.id (restrict)
  type: enum('income','expense')
  status: enum('planned','approved','incurred','settled','rejected')
  title, description
  planned_amount, actual_amount          -- bigint, grosze; null = brak
  planned_at, occurred_at                -- date (YYYY-MM-DD, bez strefy)
  document_url (nullable, https)
  approved_at (nullable)                 -- ustawia serwer, gdy finanse akceptują (też od razu rozliczają); czyści powrót do planned/rejected
  version                                -- rośnie przy każdym zapisie (ochrona przed nieaktualnym formularzem)
  created_by_member_id, updated_by_member_id -> member.id (set null)
  created_at, updated_at
  check: kwoty > 0 i jest przynajmniej jedna kwota; jest przynajmniej jedna data
```

Trasy:

- `/budget?year=` — budżet koła na rok: podsumowanie i lista pozycji (filtry: rodzaj, status, kategoria, okres, tekst; sortowanie; paginacja; eksport CSV bieżącego filtra). Bez budżetu na dany rok: stan pusty z przyciskiem utworzenia (`finances:write`).
- `/budget/new?year=` — nowa pozycja budżetu koła.
- `/budget/projects?year=` — budżety projektów obok siebie, ich suma i budżet koła z tego samego roku.
- `/budget/categories` — kategorie (dodawanie, zmiana nazwy, usuwanie nieużywanych), tylko `finances:write`.
- `/budget/entries/[id]/edit` — edycja pozycji (dla koła i projektów).
- `/projects/[id]/budget` i `/projects/[id]/budget/new` — budżet projektu (`[id]` to slug, jak w reszcie tras projektu); na stronie projektu jest link „Budżet” dla osób, które mogą go widzieć.

Uprawnienia (nowy zasób `finances`: `read`, `write`, etykieta „Finanse”; grupa „Zarząd” dostaje oba, także w istniejących bazach przez migrację):

- Budżet koła widzi i zmienia tylko `finances:read` / `finances:write` (widok: `read` lub `write`).
- Budżet projektu widzą jego kierownicy (`canManageProject`) i `finances:read`; inni członkowie nie widzą nic, także sum ani tytułów. Pozycje dodaje i zmienia kierownik swojego projektu albo `finances:write`.
- Reguły statusów (`src/lib/budgets/rules.ts`): kierownik zapisuje pozycję jako `planned` lub `incurred`. `approved`, `settled`, `rejected` ustawia tylko `finances:write`. Kierownik nie edytuje i nie usuwa pozycji `approved`, `settled` ani `rejected`, z jednym wyjątkiem: do `approved` może dopisać rzeczywistą kwotę, datę i dokument, co zmienia ją na `incurred`. Pozycja `incurred` z `approved_at` zostaje zablokowana tak samo: kierownik poprawia tylko kwotę rzeczywistą, datę realizacji i dokument, bez zmiany reszty pól, powrotu do `planned` i usunięcia (reszta pól zostaje bez zmian po stronie serwera; formularz pokazuje je jako zablokowane, a lista i formularz informują o dacie akceptacji). Usunięcie pozycji wymaga aktualnej wersji z listy.
- Każda operacja (odczyt i zapis) sprawdza uprawnienia na serwerze: `src/lib/budgets/operations.ts`.

Przyjęte wartości domyślne (docs zostawiały je otwarte; łatwo je zmienić):

- Tylko PLN. Kwoty to całkowite grosze (`bigint`), wpisywane po polsku („1 234,56”); jeden przetestowany parser i formater: `src/lib/budgets/money.ts`. Żadnych floatów.
- Załączniki tylko jako linki https (`document_url`), bez uploadu plików.
- Zatwierdzanie: według reguł wyżej (kierownik proponuje, zarząd/finanse decydują). Wyjaśnienie jest przy polu statusu w formularzu.
- Jeden budżet koła na rok kalendarzowy, tworzony na żądanie przez `finances:write`; jeden budżet projektu, tworzony z pierwszą pozycją.
- Kategorie: startowa lista (wpływy: Granty, Sponsorzy, Środki uczelniane, Zwroty, Inne wpływy; wydatki: Infrastruktura, Wydarzenia, Materiały, Delegacje, Merch, Inne wydatki) w seedzie i w migracji; zarządza nimi `finances:write`; kategorii używanej przez pozycję nie można usunąć, a rodzaj kategorii się nie zmienia.
- Podsumowania: plan = pozycje bez `rejected`; „rzeczywiste” = `incurred` i `settled`; różnica względem planu = rzeczywiste saldo − planowane saldo; dostępne środki = rzeczywiste saldo − wydatki `approved`, które jeszcze nie zaszły; nierozliczone = liczba pozycji `incurred`.
- Porównanie projektów z budżetem koła: pozycja projektu liczy się do roku swojej daty realizacji, a bez niej do roku daty planowanej.
- Dni to zwykłe daty (kolumna `date`), więc rok pozycji nie zależy od strefy czasowej serwera.
- Eksport CSV: separator `;`, BOM UTF-8 (otwiera się poprawnie w polskim Excelu), do 5000 wierszy; komórki zaczynające się od `=`, `+`, `-`, `@`, tabulatora lub CR dostają apostrof (ochrona przed wstrzykiwaniem formuł; `toCsv` w `src/lib/csv.ts`).
- Ochrona przed nieaktualnym formularzem: pole `version` pozycji; zapis z przestarzałą wersją kończy się komunikatem „Dane zmieniły się od otwarcia formularza…”.
- Usuwanie projektu: blokowane, dopóki jego budżet ma pozycje inne niż `planned`/`rejected`; w przeciwnym razie budżet znika razem z projektem (kaskada). Okno potwierdzenia na stronie projektu opisuje obie sytuacje.
- Kierownik jest rozpoznawany przez `canManageProject`, więc osoba z `projects:write` bez `finances:*` też widzi budżety projektów i ma prawa kierownika.
- Pozycja nawigacji „Budżet” dla `finances:read` albo `finances:write`. Listy i formularze dostają tylko nazwy kategorii; liczniki użycia (z wszystkich budżetów) widzi wyłącznie menedżer kategorii.

Zostaje otwarte:

- Wiele walut i przeliczanie.
- Upload plików zamiast linków; historia zmian pozycji (poza ostatnim autorem i datą).
- Limity kwot, po których kierownik wymaga zatwierdzenia, oraz osobna rola skarbnika.
- API/MCP dla finansów (pozostałe moduły mają je w `/api/v1`).
- Powiązanie z faktycznym bilansem konta bankowego koła.

### 11.3 Agendy i spotkania zarządowe ✅ zrobione

Rejestr spotkań zarządu z agendą, obecnością, decyzjami i zadaniami. Pozostałe fragmenty Fazy 11 (11.1, 11.2) są poza tym zakresem.

#### Model danych

```
board_meeting (src/db/schema/meetings.ts, migracja 0038_board_meetings)
  id, title, type: enum meeting_type('board','strategic','operational','other')
  status: enum meeting_status('planned','completed','cancelled')
  scheduled_at (data i godzina, strefa Europe/Warsaw), summary
  created_by_member_id -> member.id (set null), created_at, updated_at

board_meeting_attendee  (PK: meeting_id + member_id)
  meeting_id -> board_meeting.id (cascade), member_id -> member.id (cascade)
  presence: enum meeting_presence('present','absent','excused'), puste do czasu oznaczenia

board_meeting_agenda_item
  id, meeting_id (cascade), title, description, position
  owner_member_id -> member.id (set null), decision_notes
  needs_follow_up (boolean), updated_at

board_meeting_action_item
  id, meeting_id (cascade), agenda_item_id -> agenda_item.id (set null)
  title, description, owner_member_id -> member.id (set null)
  due_at (dzień jako lokalna północ), status: enum meeting_action_status('open','done','cancelled'), updated_at
```

Usunięcie członka usuwa jego wiersze obecności, a w punktach agendy i zadaniach zeruje właściciela; spotkania zostają.

#### Uprawnienia

- Nowy zasób `meetings` (`read`, `write`; etykieta „Spotkania zarządu”) w `src/lib/permissions/catalog.ts`. Grupa „Zarząd” dostaje oba (seed i SQL na końcu migracji). Wszystko o spotkaniach widzi tylko `meetings:read`, zmienia `meetings:write`; bez widoczności per punkt.
- Wyjątek: właściciel zadania widzi swoje otwarte zadania (tytuł, opis, termin, status — bez nazwy spotkania, agendy, notatek ani podsumowania) i może je oznaczyć jako zrobione albo otworzyć ponownie, nawet bez `meetings:read` (`listMyOpenActionItems`, `setActionItemStatus`). Nie może ich anulować, edytować ani usuwać. Zadania odwołanego spotkania znikają z pulpitu i właściciel nie może ich zmieniać (wracają, gdy spotkanie przestanie być odwołane). Dla innych osób takie zadanie „nie istnieje”. Na pulpicie karta „Twoje zadania ze spotkań” pojawia się tylko wtedy, gdy są jakieś zadania.
- Historia obecności na profilu członka (tytuł, rodzaj, data, obecność; tylko oznaczone i nieodwołane spotkania) dla `meetings:read` i dla samej osoby.

#### Trasy i działanie

- `/board/meetings` — lista: filtry (rodzaj, status, okres od–do, tekst), nadchodzące zaplanowane na górze (od najbliższego), reszta od najnowszych, paginacja po 15; pozycja „Spotkania” w menu dla `meetings:read`, kafelek na pulpicie z liczbą zaplanowanych.
- `/board/meetings/new` — formularz (tytuł, rodzaj, status, data, godzina, uczestnicy, notatki); uczestnicy są domyślnie podpowiadani z aktywnej kadencji zarządu.
- `/board/meetings/[id]` — agenda (kolejność strzałkami w górę/w dół, osoba prowadząca, decyzje, znacznik „wymaga działań”), obecność (przyciski obecny/nieobecny/usprawiedliwiony, „oznacz pozostałych jako obecnych”, dodawanie i usuwanie uczestników), zadania (właściciel, termin, status, opcjonalny punkt agendy; po terminie oznaczone na czerwono), notatki. `/board/meetings/[id]/edit` — edycja; usunięcie spotkania wymaga potwierdzenia.
- `/board/meetings/report` — raport dla wybranej kadencji (domyślnie aktywnej) albo własnego okresu: frekwencja osób wg rodzaju spotkania (obecności / spotkania, na których osoba była na liście, i odsetek spośród oznaczonych), otwarte i przeterminowane zadania, decyzje wymagające działań. Spotkania odwołane nie są liczone w niczym. Do frekwencji i liczby spotkań wchodzą tylko spotkania, które już się zaczęły albo są odbyte; zadania i decyzje bez tego ograniczenia. Okres kadencji bez dat obejmuje wszystkie spotkania; zadania i decyzje są brane ze spotkań z wybranego okresu.
- Data i godzina to czas ścienny w Europe/Warsaw niezależnie od strefy serwera i przeglądarki (`src/lib/meetings/datetime.ts`); godzina pominięta przy zmianie czasu wiosną przesuwa się do przodu (02:30 → 03:30). Terminy zadań to dni (`form-dates`).
- Ochrona przed nieaktualnym formularzem (`loadedUpdatedAt`) dla spotkania, punktu agendy i zadania, jak w projektach i członkach.

#### Przyjęte domyślne decyzje

Granularność widoczności: całe spotkanie (bez widoczności per punkt). Typy spotkań i statusów jak w modelu; „wymaga działań” to zwykła flaga logiczna. Kolejność agendy bez biblioteki przeciągania. Notatki, podsumowanie i opisy to zwykły tekst (bez Markdowna).

#### Zostaje otwarte

- Brak powiadomień o zbliżających się terminach zadań.
- Brak szerszej widoczności wybranych typów spotkań (strategiczne są tak samo tylko dla zarządu).
- Flaga „wymaga działań” nie ma stanu „załatwione” — znika razem z odznaczeniem w punkcie.
- API/MCP nie obejmują jeszcze spotkań.

---

## Faza 12 — Coolify: dostępy do infrastruktury (research zrobiony, czeka na decyzję)

Propozycja z dyskusji w issue #11: Coolify (hosting aplikacji Solvro) jako kolejna platforma we wspólnym mechanizmie dostępów z Faz 5–7.

### Wyniki researchu (2026-12-23, Coolify v4.7.13)

- **API tylko czyta zespoły i ich członków**: `GET /teams`, `GET /teams/{id}`, `GET /teams/{id}/members`, `GET /team`, `GET /team/members` (`PATCH /team` zmienia sam zespół). Nie ma endpointów zapraszania, usuwania ani zmiany ról ([routes/api.php](https://github.com/coollabsio/coolify/blob/v4.7.13/routes/api.php)). Token należy do jednego zespołu i działa w nim ([Authorization](https://coolify.io/docs/api/authorization)), więc odczyt wielu zespołów wymaga tokenu na każdy.
- **Odpowiedź o członkach** ma `id`, `name`, `email` i dane konta, ale **nie ma roli ani informacji o dostawcy logowania** ([TeamController](https://github.com/coollabsio/coolify/blob/v4.7.13/app/Http/Controllers/Api/TeamController.php)). Konto da się dopasować do członka tylko po e-mailu.
- **Zaproszenia i role** obsługuje panel: zaproszenie na adres e-mail z rolą `Owner`/`Admin`/`Member` ([Add a member](https://coolify.io/docs/core/team/members/add-a-member)). `Member` może mieć dostęp ograniczony do wybranych projektów, środowisk i zasobów ([Set member access](https://coolify.io/docs/core/team/members/set-member-access)); role opisuje [Roles & Permissions](https://coolify.io/docs/core/team/roles-and-permissions).
- **Logowanie** (tylko self-hosted): GitHub, GitLab, Google, Azure, Bitbucket, Discord, Infomaniak ([OAuth](https://coolify.io/docs/core/security/authentication/oauth/overview)) oraz Authentik, Clerk, Zitadel i **dowolny dostawca OIDC** ([SSO](https://coolify.io/docs/core/security/authentication/sso/overview), [OpenID Connect](https://coolify.io/docs/core/security/authentication/sso/oidc)). Keycloak nie ma osobnej instrukcji; pasuje ogólne OIDC, a więc Solvro Auth. Istniejące konto jest wiązane po zweryfikowanym e-mailu, a jedno konto ma jednego dostawcę.
- **Grupy i claimy z dostawcy nie nadają ról ani zespołów** ([SSO overview](https://coolify.io/docs/core/security/authentication/sso/overview)). Jedyny automat to opcjonalne dołączanie nowych kont do zespołu Root jako `Member`, który domyślnie ma odczyt całego zespołu.
- **Odebranie dostępu u dostawcy** blokuje tylko następne logowanie. Sesje, członkostwa w zespołach i tokeny API zostają i trzeba je usunąć w Coolify (tamże).
- **Czego dokumentacja nie mówi**: jak w Keycloaku ograniczyć, kto może wejść do aplikacji (to konfiguracja Keycloaka, Coolify odsyła do „polityk dostawcy"); czy planowane są zapisy członków przez API albo mapowanie grup. Nie sprawdzono, jaka wersja i konfiguracja działa w Solvro.

### Rekomendacja

Logowanie do Coolify przez Solvro Auth (OIDC), **bez zarządzania kontami z HRownika**, bo API tego nie pozwala. Sugerowany zakres po stronie HRownika:

- provider tylko do odczytu: inwentarz członków wskazanych zespołów, dopasowanie po e-mailu z `member_email`,
- rozbieżności „konto spoza HRownika" i „nieaktywny członek nadal w zespole" z akcją ręczną w Coolify (bez wykonawcy, bez porównywania ról),
- dostęp i role nadaje administrator w Coolify; auto-dołączanie do zespołu Root wyłączone.

Grupy w Keycloaku nadawane z HRownika miałyby sens najwyżej jako bramka logowania i wymagałyby nowej integracji HRownika z Keycloakiem; nie zastępują ról ani usuwania w Coolify.

## Otwarte pytania (do ustalenia przed odpowiednią fazą, nie blokują Fazy 1)

Odpowiedziane w kodzie: logowanie e-mail/hasło działa tylko w trybie deweloperskim (`src/lib/auth.ts`); `.github-private` dostaje listę wszystkich poza `inactive` (imię i nazwisko, login GitHub, bez kontaktów), a w pozostałych sekcjach README imię i nazwisko mają tylko osoby ze zgodą (`src/lib/publishing/section-data.ts`, Faza 8). Otwarte pytania z Faz 5 i 6 są przy tych fazach.

- Jaki jest faktyczny cel „grupki" w onboardingu?
- Bezpośrednie API Eventownika (Faza 4.2) — czy dodać klucze API/webhooki po stronie Eventownika (dziś ich nie ma).
- Gdzie przechowywać zdjęcia członków po odejściu od Directusa (Faza 8)?
- Czy przyjąć rekomendację dla Coolify (logowanie przez Solvro Auth, HRownik tylko czyta i pokazuje rozbieżności), które zespoły skanować i kto da tokeny (Faza 12)?
