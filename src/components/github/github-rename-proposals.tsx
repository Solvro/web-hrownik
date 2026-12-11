"use client";
import { Pencil } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { acceptGithubLoginRename } from "@/actions/github";
import { Button } from "@/components/ui/button";
import type { GithubLoginRenameProposal } from "@/lib/access/providers/github-identity";
import { showActionError } from "@/lib/show-action-error";

/** Linked accounts whose GitHub login differs from the member's profile. */
export function GithubRenameProposals({
  proposals,
}: {
  proposals: GithubLoginRenameProposal[];
}) {
  const router = useRouter();
  if (proposals.length === 0) {
    return null;
  }

  async function accept(accountId: string) {
    try {
      await acceptGithubLoginRename(accountId);
      toast.success("Login w profilu zaktualizowany");
      router.refresh();
    } catch (error) {
      showActionError(error);
    }
  }

  return (
    <section className="space-y-2">
      <h2 className="text-lg font-medium">Zmienione loginy</h2>
      <p className="text-muted-foreground text-sm">
        Login na GitHubie jest inny niż w profilu członka. Aktualizacja profilu
        nie zmienia żadnych dostępów.
      </p>
      <ul className="divide-y rounded-md border text-sm">
        {proposals.map((proposal) => (
          <li
            key={proposal.accountId}
            className="flex items-center justify-between gap-2 p-2"
          >
            <span>
              {proposal.memberName}:{" "}
              {proposal.currentLogin === null
                ? "nowy login"
                : `zmiana loginu z ${proposal.currentLogin} na`}{" "}
              <strong>{proposal.githubLogin}</strong>
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void accept(proposal.accountId)}
            >
              <Pencil aria-hidden="true" data-icon="inline-start" />
              Zaktualizuj profil
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
