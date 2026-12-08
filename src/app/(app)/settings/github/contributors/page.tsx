import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";

import { ContributorsFilters } from "@/components/github/contributors-filters";
import { ContributorsList } from "@/components/github/contributors-list";
import type { ContributorEntry } from "@/components/github/contributors-list";
import { GithubSettingsNav } from "@/components/github/github-settings-nav";
import {
  ContributorsListSkeleton,
  FiltersSkeleton,
} from "@/components/github/github-skeletons";
import { db } from "@/db";
import { externalAccount } from "@/db/schema/access";
import { githubActivityEvent } from "@/db/schema/github";
import { member } from "@/db/schema/members";
import { getCurrentMember } from "@/lib/current-member";
import { can, getMemberPermissions } from "@/lib/permissions";

export default function ContributorsPage() {
  return (
    <div className="flex flex-1 flex-col gap-6">
      <Link
        href="/settings/github"
        className="text-muted-foreground hover:text-foreground flex items-center gap-1 text-sm transition-colors"
      >
        <ArrowLeft className="size-4" />
        Wróć do przeglądu GitHub
      </Link>
      <h1 className="text-2xl font-semibold">
        Kontrybutorzy spoza listy członków
      </h1>
      <GithubSettingsNav />
      <Suspense fallback={<FiltersSkeleton width="w-36" hasFilter />}>
        <ContributorsFilters />
      </Suspense>
      <Suspense fallback={<ContributorsListSkeleton />}>
        <ContributorsContent />
      </Suspense>
    </div>
  );
}

async function ContributorsContent() {
  const currentMember = await getCurrentMember();
  const permissions =
    currentMember === null
      ? null
      : await getMemberPermissions(currentMember.id);
  if (permissions === null || !can(permissions, "projects", "write")) {
    return <p className="text-muted-foreground">Brak dostępu do GitHuba.</p>;
  }

  const canManage = can(permissions, "integrations", "write");
  const [events, members, ignored, memberOptions] = await Promise.all([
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
    canManage
      ? db
          .select({ id: member.id, fullName: member.fullName })
          .from(member)
          .orderBy(asc(member.fullName))
      : Promise.resolve<{ id: string; fullName: string }[] | undefined>(
          // eslint-disable-next-line unicorn/no-useless-undefined -- typed non-board result
          undefined,
        ),
  ]);
  const ignoredLogins = new Set(
    ignored.flatMap(({ handle }) =>
      handle === null ? [] : [handle.toLowerCase()],
    ),
  );

  const memberGithubLogins = new Set(
    members.flatMap((row) =>
      row.githubUsername === null ? [] : [row.githubUsername.toLowerCase()],
    ),
  );

  const loginMap = new Map<string, ContributorEntry>();
  for (const event of events) {
    const login = event.githubLogin;
    if (
      login === null ||
      memberGithubLogins.has(login.toLowerCase()) ||
      ignoredLogins.has(login.toLowerCase())
    ) {
      continue;
    }
    if (loginMap.has(login)) {
      continue;
    }
    const type = login.toLowerCase().includes("bot")
      ? ("bot" as const)
      : ("external contributor" as const);
    loginMap.set(login, { login, type });
  }

  const contributors = [...loginMap.values()].toSorted((a, b) =>
    a.login.localeCompare(b.login),
  );

  return (
    <ContributorsList contributors={contributors} members={memberOptions} />
  );
}
