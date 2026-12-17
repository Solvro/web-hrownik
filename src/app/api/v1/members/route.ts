import { handleCommand } from "@/lib/api/command-route";
import { createMemberCommand } from "@/lib/api/commands/members";
import { listReadOnly } from "@/lib/api/read-only";
import { memberApiConfig } from "@/lib/api/resources";

export async function GET(request: Request) {
  return listReadOnly(request, memberApiConfig);
}

export async function POST(request: Request) {
  return handleCommand(request, createMemberCommand, "members");
}
