import { asc, eq, isNull } from "drizzle-orm";
import * as z from "zod";

import { db } from "@/db";
import { boardTerm } from "@/db/schema/boards";
import { roleAssignment } from "@/db/schema/roles";
import { idInput } from "@/lib/api/commands/input";
import { toFormDate, toOptionalFormDate } from "@/lib/form-dates";
import { OperationError } from "@/lib/operation-error";
import { isPastTerm, snapshot } from "@/lib/roles/hierarchy";

import type { Reader } from "./shared";

export const getBoardTermInputSchema = z.strictObject({
  boardTermId: idInput(
    "ID kadencji. Pomiń, aby dostać aktywną kadencję.",
  ).optional(),
  includeEnded: z
    .boolean()
    .default(false)
    .meta({ description: "Dołącz także zakończone role." }),
});

export type BoardTermState = "active" | "upcoming" | "past";

/** Where a term stands, as the role hierarchy sees it. */
export async function boardTermStates(): Promise<Map<string, BoardTermState>> {
  return db.transaction(
    async (tx) => {
      const state = await snapshot(tx);
      const now = new Date();
      return new Map(
        state.terms.map((term) => [
          term.id,
          term.id === state.activeBoardTermId
            ? "active"
            : isPastTerm(state, term.id, now)
              ? "past"
              : "upcoming",
        ]),
      );
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

/** Who holds which board role in a term, with the IDs edits need. */
export async function getBoardTerm(
  _reader: Reader,
  { boardTermId, includeEnded }: z.infer<typeof getBoardTermInputSchema>,
) {
  const settings = await db.query.boardSettings.findFirst({
    columns: { activeBoardTermId: true },
  });
  const termId = boardTermId ?? settings?.activeBoardTermId ?? null;
  const term =
    termId === null
      ? undefined
      : await db.query.boardTerm.findFirst({
          columns: { id: true, name: true, startsAt: true, endsAt: true },
          where: eq(boardTerm.id, termId),
          with: {
            roleAssignments: {
              columns: { id: true, startedAt: true, endedAt: true },
              where: includeEnded ? undefined : isNull(roleAssignment.endedAt),
              orderBy: asc(roleAssignment.startedAt),
              with: {
                member: { columns: { id: true, fullName: true, status: true } },
                roleDefinition: { columns: { id: true, name: true } },
              },
            },
          },
        });
  if (term === undefined) {
    throw new OperationError(
      "not_found",
      termId === null
        ? "Żadna kadencja nie jest teraz aktywna. Podaj boardTermId jednej z kadencji z get_reference_data."
        : "Nie znaleziono kadencji zarządu.",
      "boardTermId",
    );
  }
  const states = await boardTermStates();
  return {
    id: term.id,
    name: term.name,
    startsAt: toOptionalFormDate(term.startsAt),
    endsAt: toOptionalFormDate(term.endsAt),
    state: states.get(term.id) ?? "past",
    roleAssignments: term.roleAssignments.map((assignment) => ({
      roleAssignmentId: assignment.id,
      member: assignment.member,
      role: assignment.roleDefinition,
      startedAt: toFormDate(assignment.startedAt),
      endedAt: toOptionalFormDate(assignment.endedAt),
    })),
  };
}
