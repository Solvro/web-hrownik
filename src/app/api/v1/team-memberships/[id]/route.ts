import { handleCommand } from "@/lib/api/command-route";
import { updateTeamMemberCommand } from "@/lib/api/commands/teams";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  return handleCommand(request, updateTeamMemberCommand, "team-memberships", {
    teamMembershipId: id,
  });
}
