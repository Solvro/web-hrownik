import Link from "next/link";

const links = [
  { href: "/settings/github", label: "Przegląd" },
  { href: "/settings/github/discrepancies", label: "Rozbieżności" },
  { href: "/settings/github/accounts", label: "Konta bez przypisania" },
  { href: "/settings/github/contributors", label: "Kontrybutorzy" },
  { href: "/settings/github/exceptions", label: "Wyjątki" },
  { href: "/settings/github/history", label: "Historia" },
] as const;

/** Links between the GitHub settings pages. */
export function GithubSettingsNav() {
  return (
    <nav className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {links.map(({ href, label }) => (
        <Link
          key={href}
          href={href}
          className="text-muted-foreground hover:text-foreground transition-colors"
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
