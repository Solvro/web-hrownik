"use client";

import { ArrowRight, Check, History, Trash2 } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import {
  analyzeRecruitmentImport,
  commitRecruitmentImport,
  previewRecruitmentImportAccess,
} from "@/actions/members";
import { useImportAccessReview } from "@/components/access/import-access-review";
import { ColumnMappingStep } from "@/components/members/import/column-mapping-step";
import { ImportPreviewTable } from "@/components/members/import/import-preview-table";
import { RecruitmentImportSummary } from "@/components/members/import/import-summary";
import type { RecruitmentUpload } from "@/components/members/import/import-upload-step";
import { ImportUploadStep } from "@/components/members/import/import-upload-step";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { UniversityInfoOptions } from "@/lib/integrations/topwr";
import type { ColumnMapping } from "@/lib/member-import/columns";
import type { RecruitmentImportDraft } from "@/lib/member-import/draft";
import {
  clearDraft,
  deleteDraftFile,
  loadDraft,
  loadDraftFile,
  saveDraft,
  saveDraftFile,
} from "@/lib/member-import/draft";
import type { RecruitmentAnalysisResult } from "@/lib/member-import/recruitment";
import type { RecruitmentImportRowInput } from "@/lib/schemas/member-import";
import { cn } from "@/lib/utils";

const steps = [
  { key: "upload", label: "Plik" },
  { key: "mapping", label: "Kolumny" },
  { key: "preview", label: "Osoby" },
  { key: "summary", label: "Podsumowanie" },
] as const;

type Step = (typeof steps)[number]["key"];

function parseStep(value: string | null): Step {
  return steps.find((step) => step.key === value)?.key ?? "upload";
}

/** The requested step, or the furthest one the saved progress allows. */
function availableStep(
  requested: Step,
  draft: RecruitmentImportDraft | null,
): Step {
  const analysis = draft?.analysis;
  if (requested === "summary") {
    return draft?.summary === undefined ? "upload" : "summary";
  }
  if (requested === "preview" && analysis !== undefined) {
    return analysis.missingFields.length === 0 ? "preview" : "mapping";
  }
  if (requested === "mapping" && analysis !== undefined) {
    return "mapping";
  }
  return "upload";
}

function stepUrl(step: Step): string {
  const parameters = new URLSearchParams(window.location.search);
  if (step === "upload") {
    parameters.delete("step");
  } else {
    parameters.set("step", step);
  }
  const query = parameters.toString();
  return query === "" ? window.location.pathname : `?${query}`;
}

/** Stateless on the server: the file stays in the browser and is re-sent when the mapping changes. */
async function analyze(
  file: File,
  mapping?: ColumnMapping,
): Promise<RecruitmentAnalysisResult> {
  const formData = new FormData();
  formData.set("file", file);
  if (mapping !== undefined) {
    formData.set("mapping", JSON.stringify(mapping));
  }
  return analyzeRecruitmentImport(formData);
}

export function RecruitmentImportWizard({
  sections,
  universityInfo,
  defaultJoinedAt,
  suggestedEdition,
}: {
  sections: { id: string; name: string }[];
  universityInfo: UniversityInfoOptions;
  defaultJoinedAt: string;
  suggestedEdition: string;
}) {
  const searchParameters = useSearchParams();
  const requestedStep = parseStep(searchParameters.get("step"));
  const [draft, setDraft] = useState<RecruitmentImportDraft | null>(null);
  const accessReview = useImportAccessReview();
  const [loaded, setLoaded] = useState(false);
  const fileRef = useRef<File | null>(null);

  // Progress lives in the browser, so it's read after mount; it's re-read on
  // every step change because live edits are saved without re-rendering.
  useEffect(() => {
    setDraft(loadDraft());
    setLoaded(true);
  }, [requestedStep]);

  useEffect(() => {
    // A refreshed or shared link can point at a step the saved progress
    // doesn't reach; show the URL of the step that's actually rendered.
    const requested = parseStep(
      new URLSearchParams(window.location.search).get("step"),
    );
    const actual = availableStep(requested, loadDraft());
    if (actual !== requested) {
      window.history.replaceState(null, "", stepUrl(actual));
    }
    void loadDraftFile().then((file) => {
      fileRef.current ??= file;
    });
  }, []);

  const step = loaded ? availableStep(requestedStep, draft) : null;

  function goTo(
    nextStep: Step,
    patch: Partial<Omit<RecruitmentImportDraft, "version">>,
  ) {
    setDraft(saveDraft(patch));
    window.history.pushState(null, "", stepUrl(nextStep));
  }

  async function onUpload(upload: RecruitmentUpload): Promise<string | null> {
    const result = await analyze(upload.file);
    if (!result.ok) {
      return result.error;
    }
    fileRef.current = upload.file;
    await saveDraftFile(upload.file);
    goTo("mapping", {
      upload: { edition: upload.edition, joinedAt: upload.joinedAt },
      fileName: upload.file.name,
      analysis: result.analysis,
      mappingValues: undefined,
      editedRows: undefined,
      summary: undefined,
    });
    return null;
  }

  async function onMappingConfirmed(
    mapping: ColumnMapping,
  ): Promise<string | null> {
    const analysis = draft?.analysis;
    if (
      analysis !== undefined &&
      sameMapping(mapping, analysis.mapping) &&
      analysis.rows.length > 0
    ) {
      goTo("preview", { mappingValues: undefined });
      return null;
    }
    const file = fileRef.current ?? (await loadDraftFile());
    if (file === null) {
      return "Przeglądarka nie zachowała pliku. Wgraj go jeszcze raz, żeby zmienić kolumny.";
    }
    const result = await analyze(file, mapping);
    if (!result.ok) {
      return result.error;
    }
    goTo(result.analysis.missingFields.length > 0 ? "mapping" : "preview", {
      analysis: result.analysis,
      mappingValues: undefined,
      editedRows: undefined,
    });
    return null;
  }

  async function onCommit(
    rows: RecruitmentImportRowInput[],
  ): Promise<string | null> {
    const upload = draft?.upload ?? { edition: "", joinedAt: "" };
    const input = { edition: upload.edition, joinedAt: upload.joinedAt, rows };
    const preview = await previewRecruitmentImportAccess(input);
    if (!preview.ok) {
      return preview.error;
    }
    const accessApprovals = await accessReview.review(preview.rows);
    if (accessApprovals === null) {
      return null;
    }
    const result = await commitRecruitmentImport(input, accessApprovals);
    if (!result.ok) {
      return result.error;
    }
    // Keep only the summary: the file and applicants' data aren't needed anymore.
    fileRef.current = null;
    void deleteDraftFile();
    goTo("summary", {
      summary: result.summary,
      analysis: undefined,
      mappingValues: undefined,
      editedRows: undefined,
    });
    return null;
  }

  function restart() {
    clearDraft();
    fileRef.current = null;
    setDraft(null);
    window.history.pushState(null, "", stepUrl("upload"));
  }

  const stepIndex = steps.findIndex((item) => item.key === step);

  return (
    <div className="space-y-6">
      {accessReview.dialog}
      <ol className="flex flex-wrap items-center gap-x-2 gap-y-2 text-sm">
        {steps.map((item, index) => {
          const done = index < stepIndex;
          const current = index === stepIndex;
          return (
            <li
              key={item.key}
              aria-current={current ? "step" : undefined}
              className="flex items-center gap-2"
            >
              <span
                className={cn(
                  "text-muted-foreground flex size-6 items-center justify-center rounded-full border text-xs font-medium",
                  done && "bg-primary border-primary text-primary-foreground",
                  current && "border-primary text-primary",
                )}
              >
                {done ? <Check className="size-3.5" /> : index + 1}
              </span>
              <span
                className={cn(
                  "text-muted-foreground",
                  current && "text-foreground font-medium",
                )}
              >
                {item.label}
              </span>
              {index < steps.length - 1 ? (
                <span aria-hidden className="bg-border mx-1 h-px w-6" />
              ) : null}
            </li>
          );
        })}
      </ol>

      {step === null ? (
        <div className="bg-muted h-64 max-w-2xl animate-pulse rounded-lg" />
      ) : null}

      {step === "upload" && draft?.analysis !== undefined ? (
        <Alert className="max-w-2xl">
          <History />
          <AlertTitle>Masz niedokończony import</AlertTitle>
          <AlertDescription className="space-y-3">
            <p>
              {draft.fileName ?? "Plik"}
              {draft.upload.edition === "" ? "" : `, ${draft.upload.edition}`}.
              Możesz do niego wrócić albo zacząć od nowego pliku.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={restart}
              >
                <Trash2 />
                Odrzuć
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  goTo(
                    draft.editedRows === undefined ? "mapping" : "preview",
                    {},
                  );
                }}
              >
                Wróć do importu
                <ArrowRight />
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      ) : null}

      {step === "upload" ? (
        <ImportUploadStep
          defaultValues={{
            edition: draft?.upload.edition ?? "",
            joinedAt:
              draft === null || draft.upload.joinedAt === ""
                ? defaultJoinedAt
                : draft.upload.joinedAt,
          }}
          suggestedEdition={suggestedEdition}
          onValuesChange={(upload) => {
            saveDraft({ upload });
          }}
          onUpload={onUpload}
        />
      ) : null}

      {step === "mapping" && draft?.analysis !== undefined ? (
        <ColumnMappingStep
          key={JSON.stringify(draft.analysis.mapping)}
          analysis={draft.analysis}
          fileName={draft.fileName}
          initialValues={draft.mappingValues}
          hasEditedRows={draft.editedRows !== undefined}
          onValuesChange={(mappingValues) => {
            saveDraft({ mappingValues });
          }}
          onBack={() => {
            goTo("upload", {});
          }}
          onConfirm={onMappingConfirmed}
        />
      ) : null}

      {step === "preview" && draft?.analysis !== undefined ? (
        <ImportPreviewTable
          analysis={draft.analysis}
          initialRows={draft.editedRows}
          sections={sections}
          universityInfo={universityInfo}
          onRowsChange={(editedRows) => {
            saveDraft({ editedRows });
          }}
          onBack={(editedRows) => {
            goTo("mapping", { editedRows });
          }}
          onSubmit={onCommit}
        />
      ) : null}

      {step === "summary" && draft?.summary !== undefined ? (
        <RecruitmentImportSummary
          summary={draft.summary}
          accessLabels={accessReview.labels}
          onRestart={restart}
        />
      ) : null}
    </div>
  );
}

function sameMapping(a: ColumnMapping, b: ColumnMapping): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every(
    (key) => a[key as keyof ColumnMapping] === b[key as keyof ColumnMapping],
  );
}
