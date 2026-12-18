import { handleCommand } from "@/lib/api/command-route";
import { updateSectionCommand } from "@/lib/api/commands/sections";
import { getReadOnly } from "@/lib/api/read-only";
import { sectionApiConfig } from "@/lib/api/resources";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  return getReadOnly(request, id, sectionApiConfig);
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  return handleCommand(request, updateSectionCommand, "sections", {
    sectionId: id,
  });
}
