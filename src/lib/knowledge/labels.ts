import type { KnowledgeVisibility } from "@/lib/schemas/knowledge";

export const knowledgeVisibilityLabels: Record<KnowledgeVisibility, string> = {
  all_members: "Wszyscy członkowie",
  project: "Osoby z projektu",
  project_leads: "Liderzy projektów",
  board: "Tylko zarząd",
};
