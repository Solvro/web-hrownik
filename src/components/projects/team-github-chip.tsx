"use client";
import { Plus, Unlink } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import {
  createAccessRule,
  deleteAccessRule,
  previewCreateAccessRule,
  previewDeleteAccessRule,
  previewUpdateAccessRule,
  updateAccessRule,
} from "@/actions/access";
import { createConventionTeam } from "@/actions/github";
import { TargetCombobox } from "@/components/access/target-combobox";
import { useAccessConfirmedSubmit } from "@/components/access/use-access-confirmed-submit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import type { TeamGithubChip } from "@/lib/access/github-teams-view";
import type { AccessTargetRow } from "@/lib/access/views";
import type { AccessRuleFormValues } from "@/lib/schemas/access";
import { showActionError } from "@/lib/show-action-error";
import { cn } from "@/lib/utils";

const stateStyles: Record<TeamGithubChip["state"], string> = {
  ok: "bg-success/15 text-success",
  missing: "bg-warning/15 text-warning",
  deleted: "bg-destructive/10 text-destructive",
  unmapped: "bg-muted text-muted-foreground",
};

const stateHints: Record<TeamGithubChip["state"], string> = {
  ok: "Zespół istnieje na GitHubie.",
  missing: "HRownik nie widzi tego zespołu. Uruchom skan albo zmień zespół.",
  deleted: "Zespół został usunięty na GitHubie.",
  unmapped: "Ten zespół nie ma jeszcze odpowiednika na GitHubie.",
};

function ruleFor(
  teamId: string,
  target: { externalId: string; label: string },
): AccessRuleFormValues {
  return {
    provider: "github",
    subjectType: "team",
    subjectId: teamId,
    statuses: [],
    targetKind: "github_team",
    targetId: target.externalId,
    targetLabel: target.label,
    accessLevel: "member",
  };
}

/** The GitHub team an HRownik team is mapped to, with „Zmień / Utwórz / Odłącz". */
export function TeamGithubChipControl({
  teamId,
  chip,
  targets,
  canEdit,
}: {
  teamId: string;
  chip: TeamGithubChip;
  targets: AccessTargetRow[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const confirmAccess = useAccessConfirmedSubmit();
  const [open, setOpen] = useState(false);
  const [confirmingCreate, setConfirmingCreate] = useState(false);
  const [pending, setPending] = useState(false);

  async function guarded(action: () => Promise<unknown>) {
    setPending(true);
    try {
      await action();
      router.refresh();
    } catch (error) {
      showActionError(error);
    } finally {
      setPending(false);
    }
  }

  async function map(target: { externalId: string; label: string }) {
    const input = ruleFor(teamId, target);
    const { ruleId } = chip;
    return await (ruleId === null
      ? confirmAccess.run({
          preview: async () => previewCreateAccessRule(input),
          commit: async (approved) => createAccessRule(input, approved),
          title: "Zmiana zespołu na GitHubie",
        })
      : confirmAccess.run({
          preview: async () => previewUpdateAccessRule(ruleId, input),
          commit: async (approved) => updateAccessRule(ruleId, input, approved),
          title: "Zmiana zespołu na GitHubie",
        }));
  }

  async function createAndMap() {
    const created = await createConventionTeam(teamId);
    setConfirmingCreate(false);
    const mapped = await map({ externalId: created.id, label: created.label });
    if (mapped === null) {
      toast.warning("Zespół utworzony, ale nie przypisany");
    }
  }

  async function unlink() {
    const { ruleId } = chip;
    if (ruleId === null) {
      return;
    }
    await confirmAccess.run({
      preview: async () => previewDeleteAccessRule(ruleId),
      commit: async (approved) => deleteAccessRule(ruleId, approved),
      title: "Odłączenie zespołu od GitHuba",
      confirmLabel: "Odłącz",
      destructive: true,
    });
  }

  const label =
    chip.state === "unmapped"
      ? "GitHub: brak zespołu"
      : `GitHub: ${chip.label ?? "nieznany zespół"}`;

  return (
    <>
      {confirmAccess.dialog}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button type="button" className="rounded-full">
            <Badge className={cn("cursor-pointer", stateStyles[chip.state])}>
              {label}
            </Badge>
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-72 space-y-3">
          <PopoverHeader>
            <PopoverTitle>{label}</PopoverTitle>
            <PopoverDescription>{stateHints[chip.state]}</PopoverDescription>
          </PopoverHeader>
          {canEdit ? (
            <div className="space-y-2">
              <TargetCombobox
                targets={targets.filter(({ deleted }) => !deleted)}
                value={chip.targetId ?? ""}
                onValueChange={(target) => {
                  if (target !== null) {
                    setOpen(false);
                    void guarded(async () => map(target));
                  }
                }}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  onClick={() => {
                    setOpen(false);
                    setConfirmingCreate(true);
                  }}
                >
                  <Plus aria-hidden="true" data-icon="inline-start" />
                  Utwórz
                </Button>
                {chip.ruleId === null ? null : (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={pending}
                    onClick={() => {
                      setOpen(false);
                      void guarded(unlink);
                    }}
                  >
                    <Unlink aria-hidden="true" data-icon="inline-start" />
                    Odłącz
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <p className="text-muted-foreground text-xs">
              Mapowania zmienia zarząd.
            </p>
          )}
        </PopoverContent>
      </Popover>
      <Dialog open={confirmingCreate} onOpenChange={setConfirmingCreate}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Utworzyć zespół na GitHubie?</DialogTitle>
            <DialogDescription>
              Powstanie zespół {chip.conventionName} (i zespół nadrzędny
              projektu, jeśli go brakuje). Potem zobaczysz, kogo dotyczy
              mapowanie.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              disabled={pending}
              onClick={() => {
                void guarded(createAndMap);
              }}
            >
              <Plus aria-hidden="true" data-icon="inline-start" />
              Utwórz
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
