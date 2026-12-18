import { loadActor } from "@/lib/actor";
import { handleCommand } from "@/lib/api/command-route";
import { updateMemberCommand } from "@/lib/api/commands/members";
import {
  canReadPrivateMemberData,
  loadPrivateMemberData,
} from "@/lib/api/private-data";
import { getReadOnly } from "@/lib/api/read-only";
import { memberApiConfig } from "@/lib/api/resources";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  // An edit replaces the whole e-mail list, so whoever may edit it has to be
  // able to read it.
  return getReadOnly(request, id, memberApiConfig, async (key) => {
    if (key.createdByMemberId === null) {
      return {};
    }
    const actor = await loadActor(key.createdByMemberId, "api");
    return canReadPrivateMemberData({ key, actor })
      ? loadPrivateMemberData(id)
      : {};
  });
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
