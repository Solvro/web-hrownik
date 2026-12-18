# Plan: zapis przez API i serwer MCP dla HRownika

## Cel

Agent (Claude Code, Cursor itp.) przez MCP, a zewnętrzna usługa przez REST, mają móc zrobić to, co dziś trzeba wyklikać w UI:

- członkowie: dodanie i edycja (imię i nazwisko, status, dane, e-maile),
- przynależność i role: w kole (zarząd), sekcjach, projektach i zespołach projektowych,
- projekty razem z zespołami: dodanie i edycja,
- sekcje: dodanie i edycja.

Autoryzacja kluczem z `/settings/api-keys`: `Authorization: Bearer hrk_…`.

## Decyzje

1. **Klucz działa w imieniu osoby, która go utworzyła.** Ma jej aktualne uprawnienia do członków, sekcji, projektów i ról, razem z hierarchią ról. Utrata roli w zarządzie od razu ogranicza klucz.
2. **Klucz ma dodatkowo dostęp `read` albo `write`.** Wydane wcześniej klucze pozostają tylko do odczytu. Klucze nadal tworzy wyłącznie zarząd (`roles:write`).
3. **UI, REST i MCP korzystają z tej samej logiki.** REST i MCP są dodatkowo oparte na tych samych komendach, więc nie mogą się rozjechać.
4. **Zmiany na Discordzie i GitHubie wymagają potwierdzenia**, tak jak w UI.
5. **Bez trwałego usuwania** w REST i MCP. Zmienia się status albo kończy rolę, a historia zostaje. Usuwanie jest tylko w UI.
6. **MCP w tej samej aplikacji**: `POST /api/v1/mcp`, bezstanowy Streamable HTTP.

## Architektura

```
server action ── sesja ────────────────────────────┐
                                                   ├→ Actor → src/lib/<domena>/operations.ts → PreparedChange → podgląd / zapis
REST ─┐                                            │
      ├─ klucz → komenda (src/lib/api/commands) ───┘
MCP  ─┘
```

- **Operacja** (`src/lib/<domena>/operations.ts`) sprawdza uprawnienia aktora, waliduje dane i zwraca `PreparedChange`. Nie zna sesji, HTTP ani `redirect()`.
- **Server action** zamienia sesję na aktora, wywołuje operację i odświeża strony.
- **Komenda** (`defineCommand`) dodaje nazwę, opis i schemat wejścia. `executeCommand` sprawdza klucz, pilnuje potwierdzenia, zapisuje audyt i odświeża strony.
- **Adaptery** są cienkie: `handleCommand` dla REST i rejestracja narzędzi dla MCP.

MCP używa `@modelcontextprotocol/server` v2. Jego `createMcpHandler` pasuje do Route Handlera i obsługuje także starszą wersję protokołu.

## REST

| Metoda i ścieżka              | Komenda                                   |
| ----------------------------- | ----------------------------------------- |
| `POST /members`               | `create_member`                           |
| `PATCH /members/:id`          | `update_member`                           |
| `POST /role-assignments`      | `assign_role`                             |
| `PATCH /role-assignments/:id` | `update_role_assignment`                  |
| `POST /sections`              | `create_section`                          |
| `PATCH /sections/:id`         | `update_section`                          |
| `POST /projects`              | `create_project`                          |
| `PATCH /projects/:id`         | `update_project`                          |
| `POST /projects/:id/teams`    | `create_team`                             |
| `PATCH /teams/:id`            | `update_team`                             |
| `POST /teams/:id/members`     | `add_team_member`                         |
| `PATCH /team-memberships/:id` | `update_team_member`                      |
| `GET /roles`                  | definicje ról, potrzebne do ich nadawania |

Edycja jest częściowa: pominięte pole się nie zmienia, `null` je czyści. Daty mają format `YYYY-MM-DD`.

Treść żądania to dane wejściowe narzędzia MCP o tej samej nazwie, bez ID podanego w adresie. Schematy wszystkich endpointów zwraca `GET /api/v1/commands`. ID istniejących przypisań dają odczyty z `include`, np. `GET /members/:id?include=roleAssignments,teamMemberships`.

Daty to dni w strefie Europe/Warsaw. Rola, członkostwo i data odejścia działają od razu po zapisaniu, więc API odrzuca daty z przyszłości, z wyjątkiem ról w nadchodzącej kadencji zarządu. Taką rolę można wycofać przed jej początkiem, podając samą dzisiejszą datę końca. Serwer powinien działać z `TZ=Europe/Warsaw`. Odczyt REST zwraca znaczniki czasu, zapis przyjmuje dni.

Zapis zwraca `201` albo `200`. `428` oznacza, że nic nie zapisano i trzeba potwierdzić zmiany na platformach. Błędy mają `code`, polskie `error`, a przy walidacji także `issues` ze ścieżką pola.

## Narzędzia MCP

Każda komenda z tabeli powyżej jest narzędziem o tej samej nazwie. Klucz tylko do odczytu ich nie widzi. Do tego odczyt:

| Narzędzie            | Zwraca                                                                                   |
| -------------------- | ---------------------------------------------------------------------------------------- |
| `get_reference_data` | Właściciel klucza i jego uprawnienia, sekcje, definicje ról, kadencje z aktywną, statusy |
| `search_members`     | Lista z filtrami: tekst, status, sekcja, projekt; stronicowana                           |
| `get_member`         | Profil, role, sekcje, projekty i zespoły, z ID przypisań potrzebnymi do edycji           |
| `list_projects`      | Lista z filtrami: tekst, status; stronicowana                                            |
| `get_project`        | Dane, role projektowe, zespoły ze składem, repozytoria, historia statusów                |
| `get_board_term`     | Skład zarządu w kadencji (domyślnie aktywnej) z ID przypisań                             |
| `get_section`        | Dane i skład sekcji                                                                      |

E-maile, numer indeksu, podany login Discord i notatki HR dostaje tylko klucz `write`, którego właściciel ma `members:write`. Przez REST e-maile i notatki HR widzi ten sam klucz w `GET /members/:id`, bo edycja zastępuje całą listę adresów. Numer indeksu i login Discord REST nadal pokazuje każdemu kluczowi; ogranicza to osobny PR #207.

Członkostwo w sekcji to rola „członek” o zakresie `section`. Tabela `member_section` nie jest źródłem tych danych.

### Poza zakresem

- **Później:** kadencje zarządu, repozytoria i ich przypisania do zespołów, operacje masowe ([#215](https://github.com/Solvro/web-hrownik/issues/215)), logowanie przez OAuth.
- **Celowo tylko w UI:** trwałe usuwanie, klucze API, definicje ról i grupy uprawnień, reguły i wyjątki dostępów, łączenie kont, importy.

## Potwierdzanie zmian

Zapisanie statusu lub roli może wysłać zaproszenie do organizacji GitHub albo odebrać rolę na Discordzie. Dlatego:

1. Każde wywołanie najpierw liczy podgląd.
2. Gdy na platformach nie ma nic do zrobienia, zmiana zapisuje się od razu.
3. W przeciwnym razie nic się nie zapisuje. Odpowiedź ma `status: "confirmation_required"`, opis zmian i `fingerprint` dla każdej platformy.
4. Klient powtarza to samo wywołanie z decyzją dla każdej platformy:

```json
{
  "confirmation": {
    "platforms": {
      "github": { "apply": true, "fingerprint": "…" },
      "discord": { "apply": false }
    }
  }
}
```

- Brak decyzji albo nieaktualny `fingerprint` zwraca nowy podgląd zamiast zapisu.
- `apply: false` zapisuje zmianę w HRowniku, a różnica zostaje widoczna w rozbieżnościach.
- Link zaproszenia na Discord jest tylko w odpowiedzi. Nie zapisujemy go ani nie logujemy.

Nie daje to gwarancji, że człowiek zobaczył podgląd, bo agent może potwierdzić sam. Opisy narzędzi każą mu zapytać, ale twardym ograniczeniem pozostają uprawnienia klucza.

## Luki do zamknięcia przy wyciąganiu logiki

- **Rola w zespole:** dodanie i edycja członka zespołu nie sprawdzają, że rola ma zakres `project_team`.
- **Rola w sekcji:** `resolveMemberRoleAssignments` przepuszcza rolę sekcyjną bez wskazanej sekcji.
- **Role projektowe:** zmienia je tylko zapis całego formularza. Potrzebne są operacje na pojedynczym przypisaniu dla osób z `canManageProject`.
- **Edycja projektu:** potrzebny wariant częściowy, który nie rusza ról ani repozytoriów.
- **Nieistniejące ID:** edycja członka i sekcji nie zgłaszała braku rekordu.
- **Powtórzone wywołanie:** baza nie blokuje dwóch takich samych aktywnych przypisań.
- **Daty w przyszłości:** rola działa od zapisania do jakiejkolwiek daty końca, więc API nie przyjmuje przyszłych dat początku ani końca.
- **Nadchodząca kadencja:** jej obsadę zmienia tylko osoba z najwyższym poziomem uprawnień. Dotąd pilnowało tego tylko UI.
- **Dane logowania:** kto loguje się adresem z listy `login` albo numerem indeksu osoby, staje się tą osobą. Przez API zmienić je może tylko ktoś z wyższą rolą niż ta osoba albo ona sama.

## Audyt

Tabela `api_audit_event`: źródło (REST albo MCP), klucz, właściciel, komenda, rekord, nazwy zmienionych pól i wynik. Bez wartości pól, żeby nie kopiować danych osobowych. Udana zmiana zapisuje wpis w tej samej transakcji, odrzucona osobno. Nie zapisujemy podglądów ani żądań, których treści nie da się odczytać. Operacje na platformach mają `origin` z prefiksem `api.` albo `mcp.`.

## Kolejność prac

| PR  | Zakres                                                                         |
| --- | ------------------------------------------------------------------------------ |
| 1   | Dostęp kluczy, wspólne komendy zapisu, potwierdzanie, audyt, sekcje przez REST |
| 2   | Członkowie oraz role w kole i sekcjach: wspólne operacje i REST                |
| 3   | Projekty, role projektowe, zespoły i ich skład: wspólne operacje i REST        |
| 4   | Serwer MCP i instrukcja w ustawieniach                                         |

Testów ręcznych nie robimy z prawdziwymi tokenami Discorda i GitHuba, bo dodanie członka wysyła prawdziwe zaproszenie.
