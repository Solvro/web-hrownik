import { asc, desc, eq } from "drizzle-orm";

import { db } from "@/db";
import { boardTerm } from "@/db/schema/boards";
import { projectStatusEnum, projectVisibilityEnum } from "@/db/schema/enums";
import { member } from "@/db/schema/members";
import { roleDefinition } from "@/db/schema/roles";
import { section } from "@/db/schema/sections";
import { toOptionalFormDate } from "@/lib/members/role-assignments";
import { memberStatusOptions, studyYearOptions } from "@/lib/schemas/members";

import type { Reader } from "./shared";

/** IDs and allowed values needed to call the other operations. */
export async function getReferenceData({ key, actor }: Reader) {
  const [owner, sections, roles, boardTerms, settings] = await Promise.all([
    db.query.member.findFirst({
      columns: { id: true, fullName: true },
      where: eq(member.id, actor.permissions.memberId),
    }),
    db.query.section.findMany({
      columns: { id: true, name: true, description: true },
      orderBy: asc(section.name),
    }),
    db.query.roleDefinition.findMany({
      columns: { id: true, name: true, scope: true },
      orderBy: [asc(roleDefinition.scope), asc(roleDefinition.name)],
    }),
    db.query.boardTerm.findMany({
      columns: { id: true, name: true, startsAt: true, endsAt: true },
      orderBy: [desc(boardTerm.startsAt), asc(boardTerm.name)],
    }),
    db.query.boardSettings.findFirst({ columns: { activeBoardTermId: true } }),
  ]);
  return {
    key: { name: key.name, access: key.access },
    owner: {
      id: actor.permissions.memberId,
      fullName: owner?.fullName ?? null,
      permissions: [...actor.permissions.grants].toSorted(),
      leadsProjectIds: actor.permissions.leadProjectIds,
    },
    sections,
    roles,
    boardTerms: boardTerms.map((term) => ({
      id: term.id,
      name: term.name,
      startsAt: toOptionalFormDate(term.startsAt),
      endsAt: toOptionalFormDate(term.endsAt),
      active: term.id === settings?.activeBoardTermId,
    })),
    memberStatuses: memberStatusOptions,
    studyYears: studyYearOptions,
    projectStatuses: projectStatusEnum.enumValues,
    projectVisibilities: projectVisibilityEnum.enumValues,
  };
}
