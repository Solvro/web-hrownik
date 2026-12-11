import { Badge } from "@/components/ui/badge";
import type { GithubTeamNode } from "@/lib/access/github-teams-view";
import { declineNumeric } from "@/lib/polish";

function TeamRow({ node, depth }: { node: GithubTeamNode; depth: number }) {
  return (
    <>
      <li
        className="flex flex-wrap items-center gap-2 p-2"
        style={{ paddingLeft: `${String(0.5 + depth * 1.25)}rem` }}
      >
        <span className={node.deleted ? "line-through" : "font-medium"}>
          {node.name}
        </span>
        {node.slug === null ? null : (
          <span className="text-muted-foreground text-xs">@{node.slug}</span>
        )}
        <span className="text-muted-foreground flex gap-2 text-xs">
          <span>{declineNumeric(node.memberCount, "członek")}</span>
          <span>{declineNumeric(node.repoCount, "repozytorium")}</span>
        </span>
        {node.deleted ? <Badge variant="destructive">Usunięty</Badge> : null}
        {node.deleted || node.mapped ? null : (
          <Badge variant="outline">Niezmapowany</Badge>
        )}
      </li>
      {node.children.map((child) => (
        <TeamRow key={child.id} node={child} depth={depth + 1} />
      ))}
    </>
  );
}

/** The organization's teams with their parents, sizes and mapping state. */
export function GithubTeamsTree({ roots }: { roots: GithubTeamNode[] }) {
  if (roots.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        Lista jest pusta. Uruchom skan, żeby pobrać zespoły z GitHuba.
      </p>
    );
  }
  return (
    <ul className="divide-y rounded-md border text-sm">
      {roots.map((node) => (
        <TeamRow key={node.id} node={node} depth={0} />
      ))}
    </ul>
  );
}
