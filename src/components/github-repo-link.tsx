import { GithubIcon } from "@/components/social-icons";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/** A repository's full owner/name, linked directly to GitHub. */
export function GitHubRepoLink({
  fullName,
  className,
}: {
  fullName: string;
  className?: string;
}) {
  return (
    <Badge
      variant="outline"
      asChild
      className={cn("h-7 max-w-full min-w-0 shrink px-3", className)}
    >
      <a
        href={`https://github.com/${fullName}`}
        target="_blank"
        rel="noreferrer"
        title={fullName}
      >
        <GithubIcon className="size-3.5 shrink-0" data-icon="inline-start" />
        <span className="truncate">{fullName}</span>
      </a>
    </Badge>
  );
}
