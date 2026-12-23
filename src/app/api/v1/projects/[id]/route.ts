import { handleCommand } from "@/lib/api/command-route";
import { updateProjectCommand } from "@/lib/api/commands/projects";
import { getReadOnly } from "@/lib/api/read-only";
import { projectApiConfig } from "@/lib/api/resources";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  return getReadOnly(request, id, projectApiConfig);
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  return handleCommand(request, updateProjectCommand, "projects", {
    projectId: id,
  });
}
