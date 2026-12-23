export interface NavigationCrumb {
  href: string;
  label: string;
}

const dashboard: NavigationCrumb = { href: "/", label: "Dashboard" };
const members: NavigationCrumb = { href: "/members", label: "Członkowie" };

const meetings: NavigationCrumb = {
  href: "/board/meetings",
  label: "Spotkania zarządu",
};

/** Only real pages belong here: /settings and /repos are not routes. */
export const staticNavigation: Partial<Record<string, NavigationCrumb[]>> = {
  "/": [],
  "/members": [members],
  "/members/new": [members, { href: "/members/new", label: "Dodaj członka" }],
  "/members/import": [
    members,
    { href: "/members/import", label: "Import członków" },
  ],
  "/members/import/legacy": [
    members,
    { href: "/members/import", label: "Import członków" },
    { href: "/members/import/legacy", label: "Import starego arkusza" },
  ],
  "/projects": [{ href: "/projects", label: "Projekty" }],
  "/projects/new": [
    { href: "/projects", label: "Projekty" },
    { href: "/projects/new", label: "Dodaj projekt" },
  ],
  "/knowledge": [{ href: "/knowledge", label: "Baza wiedzy" }],
  "/knowledge/new": [
    { href: "/knowledge", label: "Baza wiedzy" },
    { href: "/knowledge/new", label: "Dodaj artykuł" },
  ],
  "/sections": [{ href: "/sections", label: "Sekcje" }],
  "/boards": [{ href: "/boards", label: "Zarządy" }],
  "/budget": [{ href: "/budget", label: "Budżet" }],
  "/budget/projects": [
    { href: "/budget", label: "Budżet" },
    { href: "/budget/projects", label: "Budżety projektów" },
  ],
  "/budget/categories": [
    { href: "/budget", label: "Budżet" },
    { href: "/budget/categories", label: "Kategorie" },
  ],
  "/budget/new": [
    { href: "/budget", label: "Budżet" },
    { href: "/budget/new", label: "Dodaj pozycję" },
  ],
  "/board/meetings": [meetings],
  "/board/meetings/new": [
    meetings,
    { href: "/board/meetings/new", label: "Nowe spotkanie" },
  ],
  "/board/meetings/report": [
    meetings,
    { href: "/board/meetings/report", label: "Raport" },
  ],
  "/settings/roles": [{ href: "/settings/roles", label: "Role i uprawnienia" }],
  "/settings/api-keys": [{ href: "/settings/api-keys", label: "Klucze API" }],
};

const integrationPages: Record<string, string> = {
  accounts: "Konta spoza HRownika",
  discrepancies: "Rozbieżności",
  exceptions: "Wyjątki",
  history: "Historia",
};
for (const [provider, label] of [
  ["github", "GitHub"],
  ["discord", "Discord"],
  ["google-drive", "Dysk Google"],
]) {
  const href = `/settings/${provider}`;
  const parent = { href, label };
  staticNavigation[href] = [parent];
  const pages =
    provider === "github"
      ? {
          ...integrationPages,
          teams: "Zespoły",
          contributors: "Kontrybutorzy",
          repositories: "Repozytoria bez projektu",
          "project-repos": "Repozytoria projektów",
          publishing: "Publikowanie",
        }
      : { ...integrationPages, mappings: "Reguły dostępu" };
  for (const [segment, title] of Object.entries(pages)) {
    staticNavigation[`${href}/${segment}`] = [
      parent,
      { href: `${href}/${segment}`, label: title },
    ];
  }
}

export function withDashboard(items: NavigationCrumb[]): NavigationCrumb[] {
  return [dashboard, ...items];
}

/** A stored return URL must stay on the exact intended page. */
export function restoreNavigationHref(
  pathname: string,
  stored: string | null,
): string {
  if (stored === null || !stored.startsWith("/") || stored.startsWith("//")) {
    return pathname;
  }
  try {
    const base = "https://hrownik.invalid";
    const url = new URL(stored, base);
    return url.origin === base && url.pathname === pathname
      ? `${url.pathname}${url.search}`
      : pathname;
  } catch {
    return pathname;
  }
}
