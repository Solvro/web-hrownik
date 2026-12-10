import * as z from "zod";

import type { Transaction } from "@/db";
import { previewHasChanges } from "@/lib/access/describe";
import type { BatchExecutionResult } from "@/lib/access/executor";
import type { AccessApprovals, AccessPreview } from "@/lib/access/operations";
import {
  commitWithAccessChanges,
  previewAccessChanges,
} from "@/lib/access/operations";
import type { MemberPermissions } from "@/lib/permissions";
import { accessApprovalsSchema } from "@/lib/schemas/access";

/** Platform changes of creating one imported person, shown before the import. */
export interface ImportAccessPreviewRow {
  rowNumber: number;
  fullName: string;
  preview: AccessPreview;
}

/** Approvals per imported row (by row number), built from the per-platform checkboxes. */
export const importAccessApprovalsSchema = z.record(
  z.string(),
  accessApprovalsSchema,
);

export type ImportAccessApprovals = z.infer<typeof importAccessApprovalsSchema>;

type CreateRow = (tx: Transaction) => Promise<{ id: string }>;

/**
 * Each row is its own change, so each has its own preview and fingerprint.
 *
 * Cost: every row runs a full plan (rules, provider snapshot and member
 * facts are reloaded) inside its own rolled-back snapshot transaction, so
 * the preview is O(rows) transactions. Sharing the loaded rules/snapshot
 * across rows isn't possible while the plan is computed inside the row's
 * transaction (it must see that row's inserted member), so we accept it:
 * imports are rare and bounded by a spreadsheet's size.
 */
export async function previewImportRowAccess(
  permissions: MemberPermissions,
  row: { rowNumber: number; fullName: string },
  create: CreateRow,
): Promise<ImportAccessPreviewRow | null> {
  const preview = await previewAccessChanges(create, {
    createdMemberIds: (created) => [created.id],
    permissions,
  });
  return previewHasChanges(preview)
    ? { rowNumber: row.rowNumber, fullName: row.fullName, preview }
    : null;
}

/** Creates one imported person together with their approved platform changes. */
export async function commitImportRow<T extends { id: string }>(
  permissions: MemberPermissions,
  rowNumber: number,
  create: (tx: Transaction) => Promise<T>,
  approvals: ImportAccessApprovals,
  origin: string,
): Promise<{ created: T; access: BatchExecutionResult[] }> {
  const approved: AccessApprovals = approvals[String(rowNumber)] ?? {};
  const { result, executions } = await commitWithAccessChanges(create, {
    createdMemberIds: (created) => [created.id],
    permissions,
    approved,
    origin,
  });
  return { created: result, access: executions };
}
