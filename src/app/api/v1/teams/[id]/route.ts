import { handleCommand } from "@/lib/api/command-route";
import { updateTeamCommand } from "@/lib/api/commands/teams";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  return handleCommand(request, updateTeamCommand, "teams", { teamId: id });
}
