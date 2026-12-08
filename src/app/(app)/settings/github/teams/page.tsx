import { IntegrationRulesSection } from "@/components/access/settings/integration-sections";
import {
  CreateTeamDialog,
  MappingProposals,
  MissingProjectTeams,
} from "@/components/github/github-team-tools";
import { GithubTeamsTree } from "@/components/github/github-teams-tree";
import {
  loadGithubTeamTree,
  loadMappingProposals,
  loadProjectTeamSetups,
} from "@/lib/access/github-teams-view";
import type { GithubTeamNode } from "@/lib/access/github-teams-view";
import { getCurrentMember } from "@/lib/current-member";
import { can, getMemberPermissions } from "@/lib/permissions";

function flatten(nodes: GithubTeamNode[]): { id: string; name: string }[] {
  return nodes.flatMap((node) => [
    ...(node.deleted ? [] : [{ id: node.id, name: node.name }]),
    ...flatten(node.children),
  ]);
}

export default async function GithubTeamsPage() {
  const current = await getCurrentMember();
  const permissions =
    current === null ? null : await getMemberPermissions(current.id);
  if (permissions === null || !can(permissions, "integrations", "read")) {
    return (
      <p className="text-muted-foreground">
        Brak uprawnień do podglądu zespołów.
      </p>
    );
  }
  const canEdit = can(permissions, "integrations", "write");
  const [roots, proposals, setups] = await Promise.all([
    loadGithubTeamTree(),
    loadMappingProposals(),
    loadProjectTeamSetups(),
  ]);
  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-semibold">GitHub: zespoły i mapowania</h1>
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-medium">Zespoły organizacji</h2>
          {canEdit ? <CreateTeamDialog teams={flatten(roots)} /> : null}
        </div>
        <GithubTeamsTree roots={roots} />
      </section>
      {canEdit ? (
        <>
          <section className="space-y-3">
            <h2 className="text-lg font-medium">Zespoły projektów</h2>
            <MissingProjectTeams setups={setups} />
          </section>
          <section className="space-y-3">
            <h2 className="text-lg font-medium">Proponowane mapowania</h2>
            <p className="text-muted-foreground text-sm">
              Na podstawie dotychczasowych nazw zespołów GitHub zapisanych w
              zespołach i rolach.
            </p>
            <MappingProposals proposals={proposals} />
          </section>
        </>
      ) : null}
      <section className="space-y-3">
        <h2 className="text-lg font-medium">Mapowania</h2>
        <IntegrationRulesSection provider="github" />
      </section>
    </div>
  );
}
