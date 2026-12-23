import { and, eq, isNotNull, isNull } from "drizzle-orm";
import {
  Building2,
  FolderKanban,
  GitBranch,
  UserPlus,
  Users,
} from "lucide-react";
import Link from "next/link";
import { Suspense, cache } from "react";

import { IntegrationOverviewSection } from "@/components/access/settings/integration-sections";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { db } from "@/db";
import { externalAccount } from "@/db/schema/access";
import { githubActivityEvent } from "@/db/schema/github";
import { member } from "@/db/schema/members";
import { getVisibleDiscrepancies } from "@/lib/access/discrepancies";
import {
  DISCREPANCY_AREA_LABELS,
  discrepancyArea,
} from "@/lib/access/discrepancy-area";
import type { DiscrepancyArea } from "@/lib/access/discrepancy-area";
import { getCurrentMember } from "@/lib/current-member";
import { isRepositoryRegistered } from "@/lib/github-repository-id";
import { listOrgReposOrEmpty } from "@/lib/integrations/github";
import { can, getMemberPermissions } from "@/lib/permissions";
import { cn } from "@/lib/utils";

const DISCREPANCY_CARDS = [
  { area: "org", icon: Building2 },
  { area: "teams", icon: Users },
  { area: "repos", icon: GitBranch },
] as const;

function CountShimmer({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "via-accent/60 inline-block animate-pulse rounded-md bg-linear-to-r from-transparent to-transparent bg-[length:200%_100%] align-middle",
        className,
      )}
    >
      &nbsp;
    </span>
  );
}

export default function GithubSettingsPage() {
  return (
    <div className="space-y-6">
      <Suspense fallback={<CountShimmer className="h-32 w-full" />}>
        <IntegrationOverviewSection provider="github" />
      </Suspense>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {DISCREPANCY_CARDS.map(({ area, icon: Icon }) => (
          <Link
            key={area}
            href={`/settings/github/discrepancies?area=${area}`}
            className="block"
          >
            <Card size="sm">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Icon className="size-4" />
                  Rozbieżności: {DISCREPANCY_AREA_LABELS[area].toLowerCase()}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-3xl font-bold">
                  <Suspense fallback={<CountShimmer className="h-9 w-12" />}>
                    <DiscrepancyCount kind={area} />
                  </Suspense>
                </p>
                <p className="text-muted-foreground text-sm">
                  do rozstrzygnięcia
                </p>
              </CardContent>
            </Card>
          </Link>
        ))}
        <Link href="/settings/github/accounts" className="block">
          <Card size="sm">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Users className="size-4" />
                Konta spoza HRownika
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-3xl font-bold">
                <Suspense fallback={<CountShimmer className="h-9 w-12" />}>
                  <DiscrepancyCount kind="unknown_account" />
                </Suspense>
              </p>
              <p className="text-muted-foreground text-sm">do przejrzenia</p>
            </CardContent>
          </Card>
        </Link>
        <Link href="/settings/github/contributors" className="block">
          <Card size="sm">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <UserPlus className="size-4" />
                Kontrybutorzy spoza listy
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-3xl font-bold">
                <Suspense fallback={<CountShimmer className="h-9 w-12" />}>
                  <ContributorCount />
                </Suspense>
              </p>
              <p className="text-muted-foreground text-sm">do przejrzenia</p>
            </CardContent>
          </Card>
        </Link>
        <Link href="/settings/github/repositories" className="block">
          <Card size="sm">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <FolderKanban className="size-4" />
                Repozytoria bez projektu
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-3xl font-bold">
                <Suspense fallback={<CountShimmer className="h-9 w-12" />}>
                  <UnlinkedCount />
                </Suspense>
              </p>
              <p className="text-muted-foreground text-sm">bez projektu</p>
            </CardContent>
          </Card>
        </Link>
        <Link href="/settings/github/project-repos" className="block">
          <Card size="sm">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <GitBranch className="size-4" />
                Repozytoria bez zespołu
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-3xl font-bold">
                <Suspense fallback={<CountShimmer className="h-9 w-12" />}>
                  <ReposWithoutTeamCount />
                </Suspense>
              </p>
              <p className="text-muted-foreground text-sm">bez zespołu</p>
            </CardContent>
          </Card>
        </Link>
      </div>
    </div>
  );
}

async function ContributorCount() {
  const currentMember = await getCurrentMember();
  if (currentMember === null) {
    return "—";
  }
  const permissions = await getMemberPermissions(currentMember.id);
  if (!can(permissions, "projects", "write")) {
    return "—";
  }

  const [events, members, ignored] = await Promise.all([
    db.query.githubActivityEvent.findMany({
      where: isNull(githubActivityEvent.memberId),
      columns: { githubLogin: true },
    }),
    db.query.member.findMany({
      where: isNotNull(member.githubUsername),
      columns: { githubUsername: true },
    }),
    db.query.externalAccount.findMany({
      where: and(
        eq(externalAccount.provider, "github"),
        eq(externalAccount.disposition, "ignored"),
      ),
      columns: { handle: true },
    }),
  ]);

  const memberGithubLogins = new Set([
    ...members.flatMap((row) =>
      row.githubUsername === null ? [] : [row.githubUsername.toLowerCase()],
    ),
    ...ignored.flatMap(({ handle }) =>
      handle === null ? [] : [handle.toLowerCase()],
    ),
  ]);

  return new Set(
    events
      .flatMap((event) =>
        event.githubLogin === null ? [] : [event.githubLogin],
      )
      .filter((login) => !memberGithubLogins.has(login.toLowerCase())),
  ).size;
}

async function UnlinkedCount() {
  const currentMember = await getCurrentMember();
  if (currentMember === null) {
    return "—";
  }
  const permissions = await getMemberPermissions(currentMember.id);
  if (!can(permissions, "projects", "write")) {
    return "—";
  }

  const [linkedRepos, orgRepos] = await Promise.all([
    db.query.projectRepository.findMany({
      columns: { githubRepoId: true, githubRepoFullName: true },
    }),
    listOrgReposOrEmpty(),
  ]);

  return orgRepos.filter((repo) => !isRepositoryRegistered(repo, linkedRepos))
    .length;
}

async function ReposWithoutTeamCount() {
  const currentMember = await getCurrentMember();
  if (currentMember === null) {
    return "—";
  }
  const permissions = await getMemberPermissions(currentMember.id);
  if (!can(permissions, "projects", "write")) {
    return "—";
  }

  const linkedRepos = await db.query.projectRepository.findMany({
    with: { teams: true },
    columns: { id: true },
  });

  return linkedRepos.filter((repo) => repo.teams.length === 0).length;
}

// One computation for all the tiles of a request.
const loadDiscrepancies = cache(async () => {
  const currentMember = await getCurrentMember();
  if (currentMember === null) {
    return null;
  }
  const permissions = await getMemberPermissions(currentMember.id);
  return can(permissions, "integrations", "read")
    ? getVisibleDiscrepancies(permissions, { provider: "github" })
    : null;
});

async function DiscrepancyCount({
  kind,
}: {
  kind: DiscrepancyArea | "unknown_account";
}) {
  const discrepancies = await loadDiscrepancies();
  if (discrepancies === null) {
    return "—";
  }
  // Unknown accounts have their own tile and aren't listed as discrepancies.
  return discrepancies.filter((discrepancy) =>
    kind === "unknown_account"
      ? discrepancy.kind === kind
      : discrepancy.kind !== "unknown_account" &&
        discrepancyArea(discrepancy) === kind,
  ).length;
}
