import { inArray } from "drizzle-orm";

import {
  appNavItems,
  googleDrivePlaceholder,
  integrationSettingsHref,
} from "@/components/app-nav-items";
import type { DashboardCardItem } from "@/components/dashboard/dashboard-cards";
import {
  DashboardCards,
  IntegrationStatus,
} from "@/components/dashboard/dashboard-cards";
import { MyActionItemsCard } from "@/components/meetings/my-action-items-card";
import { OnboardingChecklist } from "@/components/members/onboarding-checklist";
import {
  DiscordIcon,
  GithubIcon,
  GoogleDriveIcon,
} from "@/components/social-icons";
import { db } from "@/db";
import { member } from "@/db/schema/members";
import { project } from "@/db/schema/projects";
import { section } from "@/db/schema/sections";
import type { AccessProviderKey } from "@/lib/access/types";
import { getDashboardAccessSummary } from "@/lib/access/views";
import { loadActor } from "@/lib/actor";
import { getCurrentMember } from "@/lib/current-member";
import {
  countUpcomingMeetings,
  listMyOpenActionItems,
} from "@/lib/meetings/queries";
import { can, filterNavItems, getMemberPermissions } from "@/lib/permissions";

const PROVIDER_ICONS = {
  discord: DiscordIcon,
  github: GithubIcon,
  google_drive: GoogleDriveIcon,
} satisfies Record<AccessProviderKey, DashboardCardItem["icon"]>;

export default async function DashboardPage() {
  const currentMember = await getCurrentMember();
  if (currentMember === null) {
    return null;
  }

  const permissions = await getMemberPermissions(currentMember.id);
  const navItems = filterNavItems(permissions, appNavItems);
  const canViewBoards = navItems.some(({ href }) => href === "/boards");
  const [memberCount, boardSettings, sectionCount, projectCount] =
    await Promise.all([
      db.$count(member, inArray(member.status, ["active", "new"])),
      canViewBoards
        ? db.query.boardSettings.findFirst({
            columns: {},
            with: { activeBoardTerm: { columns: { name: true } } },
          })
        : undefined,
      db.$count(section),
      db.$count(project),
    ]);

  const canViewMeetings = navItems.some(
    ({ href }) => href === "/board/meetings",
  );
  const [upcomingMeetings, myActionItems] = await Promise.all([
    canViewMeetings
      ? countUpcomingMeetings(await loadActor(currentMember.id, "ui"))
      : 0,
    listMyOpenActionItems(currentMember.id),
  ]);

  const boardName = boardSettings?.activeBoardTerm?.name;
  const summaries = new Map([
    [
      "/members",
      { value: memberCount, description: "Aktywni i nowi członkowie" },
    ],
    [
      "/boards",
      {
        value: boardName ?? "—",
        description:
          boardName === undefined
            ? "Brak aktywnej kadencji"
            : "Aktywna kadencja",
      },
    ],
    [
      "/board/meetings",
      { value: upcomingMeetings, description: "Zaplanowane spotkania" },
    ],
    ["/sections", { value: sectionCount, description: "Wszystkie sekcje" }],
    ["/projects", { value: projectCount, description: "Wszystkie projekty" }],
  ]);
  const accessSummary = can(permissions, "integrations", "read")
    ? await getDashboardAccessSummary(permissions)
    : [];
  const integrations: DashboardCardItem[] = accessSummary.map(
    ({ key, label, total, unknownAccounts, groups }) => {
      const href = integrationSettingsHref(key);
      return {
        href:
          total === 0
            ? href
            : total === unknownAccounts
              ? `${href}/accounts`
              : `${href}/discrepancies`,
        label,
        icon: PROVIDER_ICONS[key],
        summary: {
          value: total,
          description: <IntegrationStatus groups={groups} />,
        },
      };
    },
  );
  if (can(permissions, "integrations", "read")) {
    integrations.push({
      ...googleDrivePlaceholder,
      icon: GoogleDriveIcon,
      summary: {
        value: "Wkrótce",
        description: "Integracja z Dyskiem Google",
      },
    });
  }
  const integrationHrefs = new Set(
    accessSummary.map(({ key }) => integrationSettingsHref(key)),
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold break-words">
          Cześć, {currentMember.fullName}!
        </h1>
        <p className="text-muted-foreground">
          Zarządzaj członkami, sekcjami i projektami KN Solvro.
        </p>
      </div>
      <OnboardingChecklist
        memberId={currentMember.id}
        status={currentMember.status}
      />
      {myActionItems.length > 0 ? (
        <MyActionItemsCard items={myActionItems} />
      ) : null}
      <DashboardCards
        integrations={integrations}
        cards={navItems
          .filter(({ href }) => !integrationHrefs.has(href))
          .map((item) => ({
            ...item,
            summary: summaries.get(item.href),
          }))}
      />
    </div>
  );
}
