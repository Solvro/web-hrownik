import { handleCommand } from "@/lib/api/command-route";
import { addTeamMemberCommand } from "@/lib/api/commands/teams";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  return handleCommand(request, addTeamMemberCommand, "team-memberships", {
    teamId: id,
  });
}
