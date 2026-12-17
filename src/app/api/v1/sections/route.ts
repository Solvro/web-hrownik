import { handleCommand } from "@/lib/api/command-route";
import { createSectionCommand } from "@/lib/api/commands/sections";
import { listReadOnly } from "@/lib/api/read-only";
import { sectionApiConfig } from "@/lib/api/resources";

export async function GET(request: Request) {
  return listReadOnly(request, sectionApiConfig);
}

export async function POST(request: Request) {
  return handleCommand(request, createSectionCommand, "sections");
}
