import { handleCommand } from "@/lib/api/command-route";
import { updateRoleAssignmentCommand } from "@/lib/api/commands/roles";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  return handleCommand(
    request,
    updateRoleAssignmentCommand,
    "role-assignments",
    {
      roleAssignmentId: id,
    },
  );
}
