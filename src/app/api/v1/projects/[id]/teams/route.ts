import { handleCommand } from "@/lib/api/command-route";
import { createTeamCommand } from "@/lib/api/commands/teams";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  return handleCommand(request, createTeamCommand, "teams", { projectId: id });
}
