import type {
  RecruitmentAnalysis,
  RecruitmentImportRowResult,
} from "@/lib/member-import/recruitment";
import type { ImportSummary } from "@/lib/member-import/summary";
import type {
  ColumnMappingFormValues,
  RecruitmentImportRowInput,
} from "@/lib/schemas/member-import";

/**
 * Browser-side progress of the recruitment import, so a refresh doesn't lose
 * the mapping or the edits in the preview. The uploaded file goes to
 * IndexedDB (it can be a few MB); everything else is JSON in localStorage.
 */
export interface RecruitmentImportDraft {
  version: typeof draftVersion;
  upload: { edition: string; joinedAt: string };
  fileName?: string;
  analysis?: RecruitmentAnalysis;
  /** The mapping form as last edited, before it's confirmed. */
  mappingValues?: ColumnMappingFormValues;
  editedRows?: RecruitmentImportRowInput[];
  summary?: ImportSummary<RecruitmentImportRowResult>;
}

const draftVersion = 1;
const draftKey = "hrownik:recruitment-import";
const fileDatabase = "hrownik-recruitment-import";
const fileStore = "files";
const fileKey = "upload";

export function loadDraft(): RecruitmentImportDraft | null {
  try {
    const stored = localStorage.getItem(draftKey);
    if (stored === null) {
      return null;
    }
    const draft = JSON.parse(stored) as Partial<RecruitmentImportDraft>;
    return draft.version === draftVersion && draft.upload !== undefined
      ? (draft as RecruitmentImportDraft)
      : null;
  } catch {
    return null;
  }
}

export function saveDraft(
  patch: Partial<Omit<RecruitmentImportDraft, "version">>,
  base: RecruitmentImportDraft | null = loadDraft(),
): RecruitmentImportDraft {
  const draft: RecruitmentImportDraft = {
    version: draftVersion,
    upload: { edition: "", joinedAt: "" },
    ...base,
    ...patch,
  };
  try {
    localStorage.setItem(draftKey, JSON.stringify(draft));
  } catch {
    // Storage full or disabled: the import still works, just without restore.
  }
  return draft;
}

export function clearDraft(): void {
  try {
    localStorage.removeItem(draftKey);
  } catch {
    // Nothing stored.
  }
  void deleteDraftFile();
}

export async function deleteDraftFile(): Promise<void> {
  await withFileStore("readwrite", (store) => store.delete(fileKey));
}

export async function saveDraftFile(file: File): Promise<void> {
  await withFileStore("readwrite", (store) => store.put(file, fileKey));
}

export async function loadDraftFile(): Promise<File | null> {
  const stored = await withFileStore("readonly", (store) => store.get(fileKey));
  return stored instanceof File ? stored : null;
}

async function withFileStore(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest,
): Promise<unknown> {
  try {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(fileDatabase, 1);
      request.addEventListener("upgradeneeded", () => {
        request.result.createObjectStore(fileStore);
      });
      request.addEventListener("success", () => {
        resolve(request.result);
      });
      request.addEventListener("error", () => {
        reject(request.error ?? new Error("IndexedDB is unavailable"));
      });
    });
    try {
      return await new Promise((resolve, reject) => {
        const request = operation(
          database.transaction(fileStore, mode).objectStore(fileStore),
        );
        request.addEventListener("success", () => {
          resolve(request.result);
        });
        request.addEventListener("error", () => {
          reject(request.error ?? new Error("IndexedDB request failed"));
        });
      });
    } finally {
      database.close();
    }
  } catch {
    return null;
  }
}
