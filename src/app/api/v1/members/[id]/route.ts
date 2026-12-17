import { handleCommand } from "@/lib/api/command-route";
import { updateMemberCommand } from "@/lib/api/commands/members";
import { getReadOnly } from "@/lib/api/read-only";
import { memberApiConfig } from "@/lib/api/resources";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  return getReadOnly(request, id, memberApiConfig);
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  return handleCommand(request, updateMemberCommand, "members", {
    memberId: id,
  });
}
