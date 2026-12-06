import { inArray } from "drizzle-orm";

import { appNavItems } from "@/components/app-nav-items";
import { DashboardCards } from "@/components/dashboard/dashboard-cards";
import { db } from "@/db";
import { member } from "@/db/schema/members";
import { project } from "@/db/schema/projects";
import { section } from "@/db/schema/sections";
import { getCurrentMember } from "@/lib/current-member";
import { filterNavItems, getMemberPermissions } from "@/lib/permissions";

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
    ["/sections", { value: sectionCount, description: "Wszystkie sekcje" }],
    ["/projects", { value: projectCount, description: "Wszystkie projekty" }],
  ]);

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
      <DashboardCards
        cards={navItems.map((item) => ({
          ...item,
          summary: summaries.get(item.href),
        }))}
      />
    </div>
  );
}
