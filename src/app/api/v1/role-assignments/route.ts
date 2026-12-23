import { handleCommand } from "@/lib/api/command-route";
import { assignRoleCommand } from "@/lib/api/commands/roles";

export async function POST(request: Request) {
  return handleCommand(request, assignRoleCommand, "role-assignments");
}
