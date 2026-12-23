import { handleCommand } from "@/lib/api/command-route";
import { createProjectCommand } from "@/lib/api/commands/projects";
import { listReadOnly } from "@/lib/api/read-only";
import { projectApiConfig } from "@/lib/api/resources";

export async function GET(request: Request) {
  return listReadOnly(request, projectApiConfig);
}

export async function POST(request: Request) {
  return handleCommand(request, createProjectCommand, "projects");
}
