import * as z from "zod";

import {
  isFormDateRangeOrdered,
  optionalFormDateSchema,
} from "@/lib/schemas/dates";

export const roleAssignmentDraftSchema = z
  .object({
    roleDefinitionId: z.string().trim().min(1, "Wybierz rolę"),
    boardTermId: z.string().trim().optional(),
    sectionId: z.string().trim().optional(),
    projectId: z.string().trim().optional(),
    startedAt: optionalFormDateSchema,
    endedAt: optionalFormDateSchema,
  })
  .refine((value) => !(Boolean(value.sectionId) && Boolean(value.projectId)), {
    error: "Rola nie może mieć jednocześnie sekcji i projektu.",
    path: ["projectId"],
  })
  .refine((value) => isFormDateRangeOrdered(value.startedAt, value.endedAt), {
    error: "Data końca nie może być wcześniejsza niż data początku.",
    path: ["endedAt"],
  });

export type RoleAssignmentDraft = z.infer<typeof roleAssignmentDraftSchema>;

export const roleAssignmentDatesSchema = z.object({
  startedAt: z.string().trim().pipe(z.iso.date()).optional(),
  endedAt: optionalFormDateSchema,
});

export type RoleAssignmentDates = z.infer<typeof roleAssignmentDatesSchema>;

export const roleDefinitionFormSchema = z.object({
  scope: z.enum(["board", "section", "project_team", "project"]),
  name: z.string().trim().min(1, "Podaj nazwę roli").max(80),
  permissionGroupIds: z.array(z.string().trim()),
});

export type RoleDefinitionFormValues = z.infer<typeof roleDefinitionFormSchema>;

/**
 * The field a role's scope still needs, for showing the error next to it:
 * a section role needs a section, a board role a board term.
 */
export function missingRoleTarget(
  scope: string | undefined,
  target: { sectionId?: string; boardTermId?: string },
): { field: "sectionId" | "boardTermId"; message: string } | null {
  if (scope === "section" && (target.sectionId ?? "") === "") {
    return { field: "sectionId", message: "Wybierz sekcję" };
  }
  if (scope === "board" && (target.boardTermId ?? "") === "") {
    return { field: "boardTermId", message: "Wybierz kadencję" };
  }
  return null;
}
