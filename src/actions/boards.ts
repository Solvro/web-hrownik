"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";

import { db } from "@/db";
import { boardSettings, boardTerm } from "@/db/schema/boards";
import { getCurrentMember } from "@/lib/current-member";
import { parseFormDate } from "@/lib/members/role-assignments";
import { can, getMemberPermissions } from "@/lib/permissions";
import { withRoleHierarchy } from "@/lib/roles/hierarchy";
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

  revalidatePath("/boards");
}

export async function setActiveBoardTerm(boardTermId: string) {
  const permissions = await assertCanManageBoards();

  await withRoleHierarchy(permissions.memberId, async (tx) => {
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
  });

  revalidatePath("/boards");
  revalidatePath("/members");
}

export async function updateBoardTerm(
  boardTermId: string,
  input: BoardTermFormValues,
) {
  await assertCanManageBoards();
  const values = boardTermFormSchema.parse(input);

  await db
    .update(boardTerm)
    .set({
      name: values.name,
      startsAt: parseFormDate(values.startsAt),
      endsAt: parseFormDate(values.endsAt),
      description: emptyToNull(values.description),
      updatedAt: new Date(),
    })
    .where(eq(boardTerm.id, boardTermId));

  revalidatePath("/boards");
  revalidatePath("/members");
}

function emptyToNull(value: string | undefined): string | null {
  return value === undefined || value === "" ? null : value;
}
