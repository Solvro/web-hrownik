"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";

import type { Transaction } from "@/db";
import { boardSettings, boardTerm } from "@/db/schema/boards";
import type { AccessApprovals, AccessPreview } from "@/lib/access/operations";
import {
  commitWithAccessChanges,
  previewAccessChanges,
} from "@/lib/access/operations";
import { getCurrentMember } from "@/lib/current-member";
import { parseFormDate, toFormDate } from "@/lib/form-dates";
import { OperationError } from "@/lib/operation-error";
import { can, getMemberPermissions } from "@/lib/permissions";
import { publishedDataChanged } from "@/lib/publishing/triggers";
import {
  computeAuthority,
  isPastTerm,
  isUpcomingTerm,
  snapshot,
  withRoleHierarchy,
} from "@/lib/roles/hierarchy";
import { UPCOMING_TERM_DATES_DENIED } from "@/lib/roles/messages";
import { accessApprovalsSchema } from "@/lib/schemas/access";
import type { BoardTermFormValues } from "@/lib/schemas/boards";
import { boardTermFormSchema } from "@/lib/schemas/boards";

async function assertCanManageBoards() {
  const currentMember = await getCurrentMember();
  if (currentMember === null) {
    throw new Error("Unauthorized");
  }
  const permissions = await getMemberPermissions(currentMember.id);
  if (!can(permissions, "boards", "write")) {
    throw new Error("Tylko zarząd może zarządzać kadencjami zarządu.");
  }
  return permissions;
}

export async function createBoardTerm(input: BoardTermFormValues) {
  const permissions = await assertCanManageBoards();
  const values = boardTermFormSchema.parse(input);

  await withRoleHierarchy(permissions.memberId, async (tx) => {
    const [created] = await tx
      .insert(boardTerm)
      .values({
        name: values.name,
        startsAt: parseFormDate(values.startsAt),
        endsAt: parseFormDate(values.endsAt),
        description: emptyToNull(values.description),
      })
      .returning();

    await tx
      .insert(boardSettings)
      .values({ id: "singleton", activeBoardTermId: created.id })
      .onConflictDoNothing({ target: boardSettings.id });
  });

  publishedDataChanged();
  revalidatePath("/boards");
}

function activateTerm(boardTermId: string) {
  return async (tx: Transaction) => {
    const term = await tx.query.boardTerm.findFirst({
      where: eq(boardTerm.id, boardTermId),
    });
    if (term === undefined) {
      throw new Error("Nie znaleziono kadencji zarządu.");
    }

    await tx
      .insert(boardSettings)
      .values({ id: "singleton", activeBoardTermId: boardTermId })
      .onConflictDoUpdate({
        target: boardSettings.id,
        set: { activeBoardTermId: boardTermId, updatedAt: new Date() },
      });
  };
}

/** Diff of handing over: the old board's roles stop applying, the new one's start. */
export async function previewActiveBoardTerm(
  boardTermId: string,
): Promise<AccessPreview> {
  const permissions = await assertCanManageBoards();
  return previewAccessChanges(activateTerm(boardTermId), {
    memberIds: "all",
    permissions,
  });
}

export async function setActiveBoardTerm(
  boardTermId: string,
  approved: AccessApprovals = {},
) {
  const permissions = await assertCanManageBoards();
  const { executions } = await commitWithAccessChanges(
    activateTerm(boardTermId),
    {
      memberIds: "all",
      permissions,
      approved: accessApprovalsSchema.parse(approved),
      origin: "board.activate",
    },
  );

  publishedDataChanged();
  revalidatePath("/boards");
  revalidatePath("/members");
  return { executions };
}

export async function updateBoardTerm(
  boardTermId: string,
  input: BoardTermFormValues,
) {
  const permissions = await assertCanManageBoards();
  const values = boardTermFormSchema.parse(input);

  await withRoleHierarchy(permissions.memberId, async (tx) => {
    const before = await snapshot(tx);
    const stored = before.terms.find(({ id }) => id === boardTermId);
    await tx
      .update(boardTerm)
      .set({
        name: values.name,
        startsAt: sameDayOrNew(values.startsAt, stored?.startsAt),
        endsAt: sameDayOrNew(values.endsAt, stored?.endsAt),
        description: emptyToNull(values.description),
        updatedAt: new Date(),
      })
      .where(eq(boardTerm.id, boardTermId));
    // Dates decide whether a term is upcoming, i.e. whose seats only the top
    // level fills; moving them must not open those seats to others. The
    // name and description stay editable.
    const now = new Date();
    const after = await snapshot(tx);
    const dates = (state: typeof before) => {
      const term = state.terms.find(({ id }) => id === boardTermId);
      return JSON.stringify([term?.startsAt, term?.endsAt]);
    };
    // A term's state also depends on the active term's start, so moving one
    // term's dates may turn another one from upcoming into past.
    const states = (state: typeof before) =>
      JSON.stringify(
        state.terms.map(({ id }) => [
          id,
          isUpcomingTerm(state, id, now),
          isPastTerm(state, id, now),
        ]),
      );
    const movesUpcoming =
      dates(before) !== dates(after) &&
      (states(before) !== states(after) ||
        isUpcomingTerm(before, boardTermId, now) ||
        isUpcomingTerm(after, boardTermId, now));
    if (
      movesUpcoming &&
      !computeAuthority(before, permissions.memberId).isTop
    ) {
      throw new OperationError("forbidden", UPCOMING_TERM_DATES_DENIED);
    }
  });

  publishedDataChanged();
  revalidatePath("/boards");
  revalidatePath("/members");
}

function emptyToNull(value: string | undefined): string | null {
  return value === undefined || value === "" ? null : value;
}

/**
 * The stored time stays when its day didn't change, so renaming a term saved
 * in another timezone isn't a date change.
 */
function sameDayOrNew(
  day: string | undefined,
  stored: Date | null | undefined,
): Date | null {
  return stored != null && toFormDate(stored) === day
    ? stored
    : parseFormDate(day);
}
