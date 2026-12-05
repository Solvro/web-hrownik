import { Badge } from "@/components/ui/badge";

export type RepoGithubStatus =
  "active" | "archived" | "deleted" | "transferred";

const labels: Record<Exclude<RepoGithubStatus, "active">, string> = {
  archived: "Zarchiwizowane",
  deleted: "Usunięte z GitHuba",
  transferred: "Przeniesione poza organizację",
};

/** Flags a linked repository that needs the board's attention; renders nothing for healthy ones. */
export function RepoStatusBadge({ status }: { status: RepoGithubStatus }) {
  if (status === "active") {
    return null;
  }
  return (
    <Badge
      variant={status === "archived" ? "secondary" : "destructive"}
      title="To repozytorium wymaga uwagi zarządu — aktywność może nie być zbierana."
    >
      {labels[status]}
    </Badge>
  );
}
