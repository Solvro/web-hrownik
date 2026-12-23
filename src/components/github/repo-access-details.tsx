import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { levelLabel } from "@/lib/access/describe";
import { hasRepoIssue } from "@/lib/access/github-repo-issues";
import type { RepoAccess } from "@/lib/access/github-repo-view";

/** Expected and actual permissions of one repository; fixes live on the discrepancies page. */
export function RepoAccessDetails({
  access,
  known,
}: {
  access: RepoAccess;
  known: boolean;
}) {
  return (
    <div className="bg-muted/40 space-y-1.5 rounded-md p-2 text-xs">
      <ul className="space-y-1.5">
        {access.teams.map((team) => (
          <li
            key={team.teamId}
            className="flex flex-wrap items-center gap-x-3 gap-y-1"
          >
            <span className="font-medium">Zespół {team.label}</span>
            <span className="text-muted-foreground">
              Powinno być: {levelLabel(team.expected)}
            </span>
            <span className="text-muted-foreground">
              Jest: {known ? levelLabel(team.actual) : "nie sprawdzono"}
              {known && team.inherited ? " (z zespołu nadrzędnego)" : ""}
            </span>
            {team.mismatch ? (
              <Badge variant="destructive">Inne uprawnienia</Badge>
            ) : null}
          </li>
        ))}
        {access.direct.map((person) => (
          <li
            key={person.name}
            className="flex flex-wrap items-center gap-x-3 gap-y-1"
          >
            <span className="font-medium">{person.name}</span>
            <span className="text-muted-foreground">
              Jest: {levelLabel(person.level)}
            </span>
            <Badge variant="destructive">Dostęp poza zespołami</Badge>
          </li>
        ))}
      </ul>
      {hasRepoIssue(access) ? (
        <Link
          href="/settings/github/discrepancies?area=repos"
          className="inline-block underline underline-offset-4"
        >
          Popraw w rozbieżnościach
        </Link>
      ) : null}
    </div>
  );
}
