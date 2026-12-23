"use client";
import { CircleStop, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";

import {
  addTeamMember,
  assignRepoToTeam,
  deleteTeam,
  previewAddTeamMember,
  previewAssignRepoToTeam,
  previewDeleteTeam,
  previewRemoveTeamMember,
  previewUpdateTeamMemberDetails,
  previewUpdateTeamRepositories,
  removeTeamMember,
  updateTeam,
  updateTeamMemberDetails,
  updateTeamRepositories,
} from "@/actions/projects";
import { useAccessConfirmedSubmit } from "@/components/access/use-access-confirmed-submit";
import { DeleteButton } from "@/components/delete-button";
import { MultiSelect } from "@/components/multi-select";
import { AddTeamMemberForm } from "@/components/projects/add-team-member-form";
import { TeamForm } from "@/components/projects/team-form";
import { TeamMemberDetailsForm } from "@/components/projects/team-member-details-form";
import { TeamTargetChipControl } from "@/components/projects/team-target-chip";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { DisabledReason } from "@/components/ui/disabled-reason";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { TeamGithubChip } from "@/lib/access/github-teams-view";
import type { TeamTargetChip } from "@/lib/access/team-chips";
import type { AccessTargetRow } from "@/lib/access/views";
import { CLUB_TIME_ZONE, toClubFormDate } from "@/lib/form-dates";
import { membershipVersion } from "@/lib/projects/membership-version";
import type { RoleAssignmentAccess } from "@/lib/roles/access";
import { allowedRoleIds, assignmentDecisions } from "@/lib/roles/access";
import {
  teamRepositoryPermissionLabels,
  teamRepositoryPermissionOptions,
} from "@/lib/schemas/github";
import type { TeamRepositoryPermission } from "@/lib/schemas/github";
import type {
  AddTeamMemberFormValues,
  TeamMemberDetailsFormValues,
} from "@/lib/schemas/projects";
import { showActionError } from "@/lib/show-action-error";

interface TeamMemberRow {
  teamMemberId: string;
  memberId: string;
  fullName: string;
  roleDefinitionId: string;
  roleDefinitionName: string;
  joinedAt: Date;
  leftAt: Date | null;
}

export interface AvailableMember {
  id: string;
  fullName: string;
  status: string;
  hasProjectContributions: boolean;
  hasTeamContributions: boolean;
}

export function TeamPanel({
  assignmentAccess,
  teamId,
  teamName,
  members,
  availableMembers,
  repositories,
  selectedRepositoryIds,
  repositoryPermissions = {},
  canManage,
  hasAccessProviders = true,
  githubChip,
  githubTargets = [],
  discordChip,
  discordTargets = [],
  canEditMappings = false,
  roleDefinitions,
  projectStartedAt,
  projectEndedAt,
  firstCommitDate,
}: {
  assignmentAccess: RoleAssignmentAccess;
  teamId: string;
  teamName: string;
  members: TeamMemberRow[];
  availableMembers: AvailableMember[];
  repositories: { id: string; name: string }[];
  selectedRepositoryIds: string[];
  repositoryPermissions?: Record<string, TeamRepositoryPermission>;
  canManage: boolean;
  hasAccessProviders?: boolean;
  githubChip?: TeamGithubChip;
  githubTargets?: AccessTargetRow[];
  discordChip?: TeamTargetChip;
  discordTargets?: AccessTargetRow[];
  canEditMappings?: boolean;
  roleDefinitions: { id: string; name: string }[];
  projectStartedAt?: string;
  projectEndedAt?: string;
  firstCommitDate?: string;
}) {
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [pending, setPending] = useState(false);

  const [filterActiveOnly, setFilterActiveOnly] = useState(true);
  const [filterProjectContributions, setFilterProjectContributions] =
    useState(false);
  const [filterTeamContributions, setFilterTeamContributions] = useState(true);

  const router = useRouter();
  const confirmAccess = useAccessConfirmedSubmit();
  const { run: runConfirmed } = confirmAccess;
  const saveMemberDetails = useCallback(
    async (teamMemberId: string, details: TeamMemberDetailsFormValues) => {
      const saved = await runConfirmed({
        preview: async () =>
          previewUpdateTeamMemberDetails(teamMemberId, details),
        commit: async (approved) =>
          updateTeamMemberDetails(teamMemberId, details, approved),
      });
      if (saved === null) {
        router.refresh();
      }
      return saved;
    },
    [runConfirmed, router],
  );

  async function handleAdd(values: AddTeamMemberFormValues) {
    setPending(true);
    try {
      const saved = await runConfirmed({
        preview: async () =>
          previewAddTeamMember(
            teamId,
            values.memberId,
            values.roleDefinitionId,
          ),
        commit: async (approved) =>
          addTeamMember(
            teamId,
            values.memberId,
            values.roleDefinitionId,
            approved,
          ),
      });
      if (saved === null) {
        return;
      }
      setAddDialogOpen(false);
    } catch (error_) {
      showActionError(error_);
      router.refresh();
    } finally {
      setPending(false);
    }
  }

  async function handleRepositoryChange(nextRepositoryIds: string[]) {
    setPending(true);
    try {
      const saved = await runConfirmed({
        preview: async () =>
          previewUpdateTeamRepositories(teamId, nextRepositoryIds),
        commit: async (approved) =>
          updateTeamRepositories(teamId, nextRepositoryIds, approved),
      });
      if (saved === null) {
        router.refresh();
      }
    } catch (error_) {
      showActionError(error_);
      router.refresh();
    } finally {
      setPending(false);
    }
  }

  async function handlePermissionChange(
    projectRepositoryId: string,
    permission: TeamRepositoryPermission,
  ) {
    setPending(true);
    try {
      const saved = await runConfirmed({
        preview: async () =>
          previewAssignRepoToTeam(projectRepositoryId, teamId, permission),
        commit: async (approved) =>
          assignRepoToTeam(projectRepositoryId, teamId, permission, approved),
      });
      if (saved === null) {
        router.refresh();
      }
    } catch (error_) {
      showActionError(error_);
      router.refresh();
    } finally {
      setPending(false);
    }
  }

  async function handleRemove(teamMemberId: string) {
    setPending(true);
    try {
      await runConfirmed({
        preview: async () => previewRemoveTeamMember(teamMemberId),
        commit: async (approved) => removeTeamMember(teamMemberId, approved),
        confirmLabel: "Usuń z zespołu",
        destructive: true,
      });
    } catch (error_) {
      showActionError(error_);
      router.refresh();
    } finally {
      setPending(false);
    }
  }

  const filteredMembers = availableMembers.filter((member) => {
    if (filterActiveOnly && member.status !== "active") {
      return false;
    }
    if (filterProjectContributions && !member.hasProjectContributions) {
      return false;
    }
    if (filterTeamContributions && !member.hasTeamContributions) {
      return false;
    }
    return true;
  });

  return (
    <div className="space-y-2">
      {githubChip === undefined && discordChip === undefined ? null : (
        <div className="flex flex-wrap gap-2">
          {githubChip === undefined ? null : (
            <TeamTargetChipControl
              platform="github"
              teamId={teamId}
              chip={githubChip}
              conventionName={githubChip.conventionName}
              targets={githubTargets}
              canEdit={canEditMappings}
            />
          )}
          {discordChip === undefined ? null : (
            <TeamTargetChipControl
              platform="discord"
              teamId={teamId}
              chip={discordChip}
              targets={discordTargets}
              canEdit={canEditMappings}
            />
          )}
        </div>
      )}
      {canManage ? (
        <div className="space-y-2">
          <TeamForm
            defaultValues={{ name: teamName }}
            submitLabel="Zapisz zespół"
            onSubmit={async (values) => updateTeam(teamId, values)}
          />
          {members.length === 0 && selectedRepositoryIds.length === 0 ? (
            <DeleteButton
              action={deleteTeam.bind(null, teamId)}
              preview={previewDeleteTeam.bind(null, teamId)}
              hasAccessProviders={hasAccessProviders}
              confirmMessage={`Na pewno usunąć zespół "${teamName}"?`}
            >
              Usuń zespół
            </DeleteButton>
          ) : null}
        </div>
      ) : null}
      <ul className="divide-y rounded-md border">
        {members
          .toSorted(
            (first, second) =>
              first.joinedAt.getTime() - second.joinedAt.getTime(),
          )
          .map((memberRow) => {
            const access = assignmentDecisions(assignmentAccess, {
              ...memberRow,
              endedAt: memberRow.leftAt,
            });
            return (
              <li
                key={memberRow.teamMemberId}
                className="flex items-center justify-between p-2 text-sm"
              >
                <div>
                  <span>{memberRow.fullName}</span>
                  <span className="text-muted-foreground ml-2">
                    {memberRow.joinedAt.toLocaleDateString("pl-PL", {
                      timeZone: CLUB_TIME_ZONE,
                    })}{" "}
                    –{" "}
                    {memberRow.leftAt?.toLocaleDateString("pl-PL", {
                      timeZone: CLUB_TIME_ZONE,
                    }) ?? "obecnie"}
                  </span>
                </div>
                {canManage ? (
                  <div className="flex items-center gap-2">
                    <TeamMemberDetailsForm
                      access={access}
                      memberId={memberRow.teamMemberId}
                      roleDefinitionId={memberRow.roleDefinitionId}
                      roleDefinitions={roleDefinitions.filter(
                        (role) =>
                          role.id === memberRow.roleDefinitionId ||
                          allowedRoleIds(
                            assignmentAccess,
                            memberRow.memberId,
                          ).includes(role.id),
                      )}
                      joinedAt={toClubFormDate(memberRow.joinedAt)}
                      leftAt={
                        memberRow.leftAt === null
                          ? ""
                          : toClubFormDate(memberRow.leftAt)
                      }
                      loadedVersion={membershipVersion(memberRow)}
                      projectStartedAt={projectStartedAt}
                      projectEndedAt={projectEndedAt}
                      firstCommitDate={firstCommitDate}
                      disabled={pending}
                      onSubmit={async (values) => {
                        setPending(true);
                        try {
                          const saved = await saveMemberDetails(
                            memberRow.teamMemberId,
                            values,
                          );
                          return saved !== null;
                        } catch (error_) {
                          showActionError(error_);
                          router.refresh();
                          return false;
                        } finally {
                          setPending(false);
                        }
                      }}
                    />
                    {memberRow.leftAt === null ? (
                      <DisabledReason decision={access.end}>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={pending || !access.end.allowed}
                          onClick={() =>
                            void handleRemove(memberRow.teamMemberId)
                          }
                        >
                          <CircleStop
                            aria-hidden="true"
                            data-icon="inline-start"
                          />
                          Zakończ
                        </Button>
                      </DisabledReason>
                    ) : null}
                  </div>
                ) : (
                  <span className="text-muted-foreground">
                    {memberRow.roleDefinitionName}
                  </span>
                )}
              </li>
            );
          })}
        {members.length === 0 ? (
          <li className="text-muted-foreground p-2 text-sm">Brak członków</li>
        ) : null}
      </ul>
      <div className="space-y-1">
        <p className="text-muted-foreground text-xs">Repozytoria zespołu</p>
        {canManage ? (
          <MultiSelect
            options={repositories.map((repo) => ({
              value: repo.id,
              label: repo.name,
            }))}
            value={selectedRepositoryIds}
            onChange={(value) => void handleRepositoryChange(value)}
            placeholder="Wybierz repozytoria"
          />
        ) : null}
        {canManage && selectedRepositoryIds.length > 0 ? (
          <ul className="space-y-1">
            {repositories
              .filter((repo) => selectedRepositoryIds.includes(repo.id))
              .map((repo) => (
                <li
                  key={repo.id}
                  className="flex items-center justify-between gap-2 text-sm"
                >
                  <span className="truncate">{repo.name}</span>
                  <Select
                    value={repositoryPermissions[repo.id] ?? "push"}
                    disabled={pending}
                    onValueChange={(value) => {
                      void handlePermissionChange(
                        repo.id,
                        value as TeamRepositoryPermission,
                      );
                    }}
                  >
                    <SelectTrigger
                      className="h-7 w-44"
                      aria-label={`Uprawnienie do ${repo.name}`}
                    >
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
                </li>
              ))}
          </ul>
        ) : canManage ? null : selectedRepositoryIds.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            Brak przypisanych repozytoriów
          </p>
        ) : (
          <div className="text-sm">
            {repositories
              .filter((repo) => selectedRepositoryIds.includes(repo.id))
              .map((repo) => repo.name)
              .join(", ")}
          </div>
        )}
      </div>
      {canManage && availableMembers.length > 0 ? (
        <Dialog open={addDialogOpen} onOpenChange={setAddDialogOpen}>
          <DialogTrigger asChild>
            <Button type="button" size="sm">
              <Plus aria-hidden="true" data-icon="inline-start" />
              Dodaj do zespołu
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Dodaj do zespołu</DialogTitle>
              <DialogDescription>
                Wybierz członka i jedną ze zdefiniowanych ról projektowych.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-3">
              <div className="flex flex-wrap gap-2">
                <label className="flex items-center gap-1.5 text-xs">
                  <input
                    type="checkbox"
                    checked={filterActiveOnly}
                    onChange={(event) => {
                      setFilterActiveOnly(event.target.checked);
                    }}
                  />
                  Tylko aktywni
                </label>
                <label className="flex items-center gap-1.5 text-xs">
                  <input
                    type="checkbox"
                    checked={filterProjectContributions}
                    onChange={(event) => {
                      setFilterProjectContributions(event.target.checked);
                    }}
                  />
                  Z kontrybucjami w projekcie
                </label>
                <label className="flex items-center gap-1.5 text-xs">
                  <input
                    type="checkbox"
                    checked={filterTeamContributions}
                    onChange={(event) => {
                      setFilterTeamContributions(event.target.checked);
                    }}
                  />
                  Z kontrybucjami w zespole
                </label>
              </div>
              <AddTeamMemberForm
                assignmentAccess={assignmentAccess}
                members={filteredMembers.map((member) => ({
                  id: member.id,
                  fullName: member.fullName,
                }))}
                roleDefinitions={roleDefinitions}
                disabled={pending}
                onSubmit={handleAdd}
              />
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}
