import * as z from "zod";

import { toOptionalFormDate } from "@/lib/form-dates";
import { OperationError } from "@/lib/operation-error";
import { projectEndDate } from "@/lib/project-dates";
import type { ProjectRow } from "@/lib/projects/mutations";
import { assertReportAllowed } from "@/lib/projects/mutations";
import {
  prepareCreateProject,
  prepareUpdateProjectDetails,
} from "@/lib/projects/operations";
import { projectFormSchema } from "@/lib/schemas/projects";

import { assertEndNotInFuture, dateInput, today } from "./dates";
import { defineCommand } from "./define";
import {
  assertAnyChange,
  clearableText,
  idInput,
  nullToEmpty,
  optionalText,
} from "./input";

const { shape } = projectFormSchema;

/** `text` decides what null means: clearing on edit, nothing on creation. */
function links(text: typeof clearableText) {
  return {
    productionUrl: text("Adres działającej aplikacji."),
    driveFolderUrl: text("Link do folderu projektu na Dysku Google."),
    projectCardDriveUrl: text("Link do karty projektu."),
    reportDriveUrl: text(
      "Link do raportu końcowego, tylko dla zakończonego projektu.",
    ),
  };
}

const descriptions = {
  name: "Nazwa projektu.",
  slug: "Niepowtarzalny fragment adresu: małe litery, cyfry i myślniki.",
  status:
    "Status projektu: active (aktywny), completed (zakończony), suspended (wstrzymany).",
  visibility: "Widoczność: internal (wewnętrzny) albo public (publiczny).",
  startedAt:
    "Data rozpoczęcia. Przy tworzeniu domyślnie dzisiaj; zakończony projekt podany tylko z datą zakończenia nie ma daty rozpoczęcia.",
  leaderboardLimit: "Liczba osób w rankingu aktywności, od 1 do 50.",
  leaderboardIncludeExternal:
    "Czy ranking uwzględnia osoby spoza listy członków.",
  leaderboardIncludeBots: "Czy ranking uwzględnia boty.",
} as const;

function projectData(row: ProjectRow) {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    status: row.status,
    visibility: row.visibility,
    productionUrl: row.productionUrl,
    driveFolderUrl: row.driveFolderUrl,
    projectCardDriveUrl: row.projectCardDriveUrl,
    reportDriveUrl: row.reportDriveUrl,
    startedAt: toOptionalFormDate(row.startedAt),
    endedAt: toOptionalFormDate(projectEndDate(row)),
    leaderboardLimit: row.leaderboardLimit,
    leaderboardIncludeExternal: row.leaderboardIncludeExternal,
    leaderboardIncludeBots: row.leaderboardIncludeBots,
  };
}

function createdOutcome({ project }: { project: ProjectRow }) {
  return {
    data: projectData(project),
    revalidate: ["/projects", `/projects/${project.slug}`],
  };
}

function updatedOutcome({
  before,
  after,
}: {
  before: ProjectRow;
  after: ProjectRow;
}) {
  return {
    data: projectData(after),
    // The page lives under the slug, which may have just changed.
    revalidate: [
      "/projects",
      ...new Set([`/projects/${before.slug}`, `/projects/${after.slug}`]),
    ],
  };
}

export const createProjectCommand = defineCommand({
  name: "create_project",
  title: "Dodaj projekt",
  description:
    "Tworzy projekt bez zespołów, ról i repozytoriów. Zakończony projekt (np. dopisywany do historii) może od razu dostać datę zakończenia. Zespoły i role dodaj osobno, repozytoria podłącza się w HRowniku. Bez daty rozpoczęcia projekt zaczyna się dzisiaj.",
  entityType: "project",
  idField: null,
  input: z.strictObject({
    name: z.string().trim().meta({ description: descriptions.name }),
    slug: z.string().trim().meta({ description: descriptions.slug }),
    status: shape.status
      .default("active")
      .meta({ description: descriptions.status }),
    visibility: shape.visibility
      .default("internal")
      .meta({ description: descriptions.visibility }),
    startedAt: dateInput(descriptions.startedAt),
    endedAt: dateInput(
      "Data zakończenia, tylko dla projektu zakończonego (status completed); domyślnie dzisiaj.",
    ),
    ...links(optionalText),
    leaderboardLimit: shape.leaderboardLimit
      .default(5)
      .meta({ description: descriptions.leaderboardLimit }),
    leaderboardIncludeExternal: z
      .boolean()
      .default(true)
      .meta({ description: descriptions.leaderboardIncludeExternal }),
    leaderboardIncludeBots: z
      .boolean()
      .default(false)
      .meta({ description: descriptions.leaderboardIncludeBots }),
  }),
  prepare: async (actor, input) => {
    const values = nullToEmpty(input);
    assertReportAllowed(values.status, values.reportDriveUrl);
    if (values.endedAt !== undefined && values.status !== "completed") {
      throw new OperationError(
        "invalid",
        "Datę zakończenia ma tylko projekt zakończony.",
        "endedAt",
      );
    }
    assertEndNotInFuture(values.endedAt);
    return {
      change: await prepareCreateProject(actor, {
        // A completed project given only its end has no known start.
        ...(values.endedAt === undefined && { startedAt: today() }),
        ...(values.status === "completed" && { endedAt: today() }),
        ...values,
        repositoryIds: [],
        projectRoles: [],
      }),
      outcome: createdOutcome,
    };
  },
});

export const updateProjectCommand = defineCommand({
  name: "update_project",
  title: "Zmień projekt",
  description:
    "Zmienia podane dane projektu. Pominięte pola, role, zespoły i repozytoria pozostają bez zmian. Zmiana statusu trafia do historii, zakończenie projektu ustawia datę końca, a po ponownym otwarciu nie jest zwracana (odczyt REST pokazuje zapisaną wartość, która liczy się tylko przy statusie completed). Ponowne otwarcie projektu bez daty rozpoczęcia ustawia ją na dzisiaj. Ponowne zakończenie ustawia dzisiejszą datę; przywrócić wcześniejszą można tylko w aplikacji, cofając wpis w historii statusów. Link do raportu zostaje zapisany. Zakończenie może odebrać członkom dostępy na platformach.",
  entityType: "project",
  idField: "projectId",
  input: z.strictObject({
    projectId: idInput("ID projektu (nie slug)."),
    name: z.string().trim().optional().meta({ description: descriptions.name }),
    slug: z.string().trim().optional().meta({ description: descriptions.slug }),
    status: shape.status.optional().meta({ description: descriptions.status }),
    visibility: shape.visibility
      .optional()
      .meta({ description: descriptions.visibility }),
    startedAt: dateInput(descriptions.startedAt),
    ...links(clearableText),
    leaderboardLimit: shape.leaderboardLimit
      .optional()
      .meta({ description: descriptions.leaderboardLimit }),
    leaderboardIncludeExternal: z
      .boolean()
      .optional()
      .meta({ description: descriptions.leaderboardIncludeExternal }),
    leaderboardIncludeBots: z
      .boolean()
      .optional()
      .meta({ description: descriptions.leaderboardIncludeBots }),
  }),
  prepare: async (actor, { projectId, ...values }) => {
    assertAnyChange(values);
    return {
      change: await prepareUpdateProjectDetails(
        actor,
        projectId,
        nullToEmpty(values),
      ),
      outcome: updatedOutcome,
    };
  },
});

export const projectCommands = [createProjectCommand, updateProjectCommand];
