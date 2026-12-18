import { OperationError } from "@/lib/operation-error";

export const SELF_DISCORD_EDIT_MESSAGE =
  "Konta na Discordzie nie możesz zmienić samodzielnie. Poproś zarząd o powiązanie.";

function normalize(value: string | null): string | null {
  const normalized = value?.trim().replace(/^@/u, "").toLowerCase() ?? "";
  return normalized === "" ? null : normalized;
}

/**
 * Linking a Discord account is the board's call: a member (the board
 * included) must not point their own profile at someone else's account,
 * so changing one's own Discord handle is refused on the server.
 */
export function assertDiscordHintEditable(input: {
  actorMemberId: string;
  memberId: string;
  current: string | null;
  next: string | null;
}): void {
  if (
    input.actorMemberId === input.memberId &&
    normalize(input.current) !== normalize(input.next)
  ) {
    throw new OperationError("forbidden", SELF_DISCORD_EDIT_MESSAGE);
  }
}
