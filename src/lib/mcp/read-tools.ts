import * as z from "zod";

import {
  getBoardTerm,
  getBoardTermInputSchema,
} from "@/lib/api/queries/boards";
import {
  getMember,
  getMemberInputSchema,
  searchMembers,
  searchMembersInputSchema,
} from "@/lib/api/queries/members";
import {
  getProject,
  getProjectInputSchema,
  listProjects,
  listProjectsInputSchema,
} from "@/lib/api/queries/projects";
import { getReferenceData } from "@/lib/api/queries/reference";
import { getSection, getSectionInputSchema } from "@/lib/api/queries/sections";
import type { Reader } from "@/lib/api/queries/shared";

export interface ReadTool {
  name: string;
  title: string;
  description: string;
  input: z.ZodObject;
  run: (reader: Reader, input: unknown) => Promise<Record<string, unknown>>;
}

function defineReadTool<Schema extends z.ZodObject>(
  tool: Omit<ReadTool, "input" | "run"> & {
    input: Schema;
    read: (
      reader: Reader,
      input: z.infer<Schema>,
    ) => Promise<Record<string, unknown>>;
  },
): ReadTool {
  const { read, ...definition } = tool;
  return {
    ...definition,
    run: async (reader, input) => read(reader, tool.input.parse(input)),
  };
}

export const READ_TOOLS: readonly ReadTool[] = [
  defineReadTool({
    name: "get_reference_data",
    title: "Dane pomocnicze",
    description:
      "Zwraca właściciela klucza i jego uprawnienia (tylko dla klucza z dostępem do zapisu), sekcje, definicje ról z zakresem (board: zarząd, section: sekcja, project: cały projekt, project_team: zespół projektowy), kadencje zarządu ze stanem (active: aktywna, upcoming: nadchodząca, past: zakończona) oraz dozwolone statusy. Zacznij od tego, gdy potrzebujesz ID sekcji, roli albo kadencji.",
    input: z.strictObject({}),
    read: async (reader) => getReferenceData(reader),
  }),
  defineReadTool({
    name: "search_members",
    title: "Szukaj członków",
    description:
      "Wyszukuje członków koła po imieniu, nazwisku lub loginie GitHub (a klucz, który widzi e-maile, także po adresie e-mail), z filtrem statusu, sekcji i projektu. Wyniki są stronicowane, `total` to liczba wszystkich pasujących osób.",
    input: searchMembersInputSchema,
    read: searchMembers,
  }),
  defineReadTool({
    name: "get_member",
    title: "Pokaż członka",
    description:
      "Zwraca profil członka oraz wszystkie jego role i zespoły, także zakończone, z ID przypisań potrzebnymi do ich zmiany. E-maile, numer indeksu, podaną nazwę na Discordzie i notatki HR widzi tylko klucz z dostępem do zapisu, którego właściciel zarządza członkami.",
    input: getMemberInputSchema,
    read: getMember,
  }),
  defineReadTool({
    name: "list_projects",
    title: "Szukaj projektów",
    description:
      "Zwraca projekty koła, z filtrem po nazwie i statusie. Wyniki są stronicowane, `total` to liczba wszystkich pasujących projektów.",
    input: listProjectsInputSchema,
    read: listProjects,
  }),
  defineReadTool({
    name: "get_project",
    title: "Pokaż projekt",
    description:
      "Zwraca dane projektu, role w całym projekcie, zespoły ze składem (także byłe osoby), repozytoria i historię statusów, z ID potrzebnymi do zmian.",
    input: getProjectInputSchema,
    read: getProject,
  }),
  defineReadTool({
    name: "get_board_term",
    title: "Pokaż zarząd",
    description:
      "Zwraca skład zarządu w kadencji, domyślnie aktywnej: osoby, ich role i ID przypisań potrzebne do zakończenia roli. Przydaje się przy obsadzaniu następnej kadencji.",
    input: getBoardTermInputSchema,
    read: getBoardTerm,
  }),
  defineReadTool({
    name: "get_section",
    title: "Pokaż sekcję",
    description:
      "Zwraca sekcję i role jej członków z ID przypisań potrzebnymi do ich zmiany.",
    input: getSectionInputSchema,
    read: getSection,
  }),
];
