"use client";
import { Link2 } from "lucide-react";
import { useState } from "react";

import { assignRepoToTeam, previewAssignRepoToTeam } from "@/actions/projects";
import { useAccessConfirmedSubmit } from "@/components/access/use-access-confirmed-submit";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { TeamRepositoryPermission } from "@/lib/schemas/github";
import {
  teamRepositoryPermissionLabels,
  teamRepositoryPermissionOptions,
} from "@/lib/schemas/github";
import { showActionError } from "@/lib/show-action-error";

export function AssignRepoToTeam({
  repoId,
  teams,
}: {
  repoId: string;
  repoFullName: string;
  projectId: string;
  projectName: string;
  teams: { id: string; name: string }[];
}) {
  const [selectedTeamId, setSelectedTeamId] = useState<string>(
    teams[0]?.id ?? "",
  );
  const [permission, setPermission] =
    useState<TeamRepositoryPermission>("push");
  const [pending, setPending] = useState(false);
  const confirmAccess = useAccessConfirmedSubmit();
  const [assigned, setAssigned] = useState(false);

  async function handleAssign() {
    if (selectedTeamId === "") {
      return;
    }
    setPending(true);
    try {
      const saved = await confirmAccess.run({
        preview: async () =>
          previewAssignRepoToTeam(repoId, selectedTeamId, permission),
        commit: async (approved) =>
          assignRepoToTeam(repoId, selectedTeamId, permission, approved),
      });
      if (saved !== null) {
        setAssigned(true);
      }
    } catch (error_) {
      showActionError(error_);
    } finally {
      setPending(false);
    }
  }

  if (assigned) {
    return <span className="text-xs text-green-600">Przypisano</span>;
  }

  return (
    <div className="flex items-center gap-2">
      {confirmAccess.dialog}
      <Select value={selectedTeamId} onValueChange={setSelectedTeamId}>
        <SelectTrigger className="h-8 w-44">
          <SelectValue placeholder="Wybierz zespół" />
        </SelectTrigger>
        <SelectContent>
          {teams.map((team) => (
            <SelectItem key={team.id} value={team.id}>
              {team.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={permission}
        onValueChange={(value) => {
          setPermission(value as TeamRepositoryPermission);
        }}
      >
        <SelectTrigger className="h-8 w-44" aria-label="Uprawnienie">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {teamRepositoryPermissionOptions.map((option) => (
            <SelectItem key={option} value={option}>
              {teamRepositoryPermissionLabels[option]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button
        type="button"
        size="sm"
        className="h-8"
        disabled={pending || selectedTeamId === ""}
        onClick={() => void handleAssign()}
      >
        <Link2 aria-hidden="true" data-icon="inline-start" />
        Przypisz
      </Button>
    </div>
  );
}
