"use client";
import { Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import {
  acceptLegacyTeamSlug,
  discardLegacyTeamSlug,
  previewAcceptLegacyTeamSlug,
} from "@/actions/github";
import { useAccessConfirmedSubmit } from "@/components/access/use-access-confirmed-submit";
import { Button } from "@/components/ui/button";
import type { LegacyTeamSlug } from "@/lib/access/github-legacy-slugs";
import { showActionError } from "@/lib/show-action-error";

const subjectLabels: Record<LegacyTeamSlug["subjectType"], string> = {
  team: "Zespół",
  role_definition: "Rola",
};

/** Team slugs from before rule-based mapping, waiting to be mapped or discarded. */
export function GithubLegacySlugs({ items }: { items: LegacyTeamSlug[] }) {
  const router = useRouter();
  const confirmAccess = useAccessConfirmedSubmit();
  if (items.length === 0) {
    return null;
  }

  async function accept(id: string) {
    try {
      const done = await confirmAccess.run({
        preview: async () => previewAcceptLegacyTeamSlug(id),
        commit: async (approved) => acceptLegacyTeamSlug(id, approved),
        title: "Utworzenie mapowania zespołu",
      });
      if (done !== null) {
        toast.success("Mapowanie utworzone");
        router.refresh();
      }
    } catch (error) {
      showActionError(error);
    }
  }

  async function discard(id: string) {
    try {
      await discardLegacyTeamSlug(id);
      toast.success("Propozycja odrzucona");
      router.refresh();
    } catch (error) {
      showActionError(error);
    }
  }

  return (
    <section className="space-y-2">
      {confirmAccess.dialog}
      <h2 className="text-lg font-medium">Proponowane mapowania</h2>
      <p className="text-muted-foreground text-sm">
        Te zespoły przypisano do GitHuba jeszcze starym sposobem. Utwórz dla
        nich mapowanie albo odrzuć propozycję.
      </p>
      <ul className="divide-y rounded-md border text-sm">
        {items.map((item) => (
          <li
            key={item.id}
            className="flex items-center justify-between gap-2 p-2"
          >
            <span>
              {subjectLabels[item.subjectType]} {item.subjectName}:{" "}
              {item.target === null ? (
                <span className="text-muted-foreground">
                  zespołu {item.slug} nie ma już na GitHubie
                </span>
              ) : (
                <>
                  na GitHubie <strong>{item.target.label}</strong>
                </>
              )}
            </span>
            <span className="flex gap-2">
              {item.target === null ? null : (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void accept(item.id)}
                >
                  <Plus aria-hidden="true" data-icon="inline-start" />
                  Utwórz mapowanie
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void discard(item.id)}
              >
                <X aria-hidden="true" data-icon="inline-start" />
                Odrzuć
              </Button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
