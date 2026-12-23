import {
  getBotMember,
  getDiscordGuild,
  getDiscordGuildId,
  isDiscordConfigured,
} from "@/lib/integrations/discord";
import { roleHasElevatedPermissions } from "@/lib/integrations/discord-permissions";

import type { TargetState } from "../types";
import {
  executeDiscordOperation,
  readDiscordLiveState,
} from "./discord-execute";
import { getDiscordHealth } from "./discord-health";
import {
  buildGuildTarget,
  buildRoleTargets,
  guildTarget,
  scanDiscord,
} from "./discord-scan";
import type {
  AccessProvider,
  DefaultAccessRule,
  ProviderCapabilities,
  ScannedTarget,
} from "./types";

export const DISCORD_PROVIDER_CAPABILITIES: ProviderCapabilities = {
  inviteWithoutAccount: true,
  addRequiresMembership: true,
  scanObservesInvites: false,
  inviteProducesLink: true,
};

async function listTargets(
  kind: Parameters<AccessProvider["listTargets"]>[0],
): Promise<ScannedTarget[]> {
  if (kind !== "discord_role" && kind !== "discord_guild") {
    return [];
  }
  const [guild, bot] = await Promise.all([getDiscordGuild(), getBotMember()]);
  return kind === "discord_guild"
    ? [buildGuildTarget(guild)]
    : buildRoleTargets(guild, bot);
}

function defaultRules(): DefaultAccessRule[] {
  const guildId = getDiscordGuildId();
  if (guildId === null) {
    return [];
  }
  return [
    {
      subjectType: "member_status",
      subjectId: null,
      statuses: ["new", "active", "honorary"],
      target: guildTarget(guildId),
      targetLabel: "Serwer Discord",
      level: null,
    },
  ];
}

function hasElevatedPermissions(target: TargetState): boolean {
  const { permissions } = target.metadata;
  return (
    target.target.kind === "discord_role" &&
    typeof permissions === "string" &&
    roleHasElevatedPermissions({ permissions })
  );
}

export const discordProvider: AccessProvider = {
  key: "discord",
  label: "Discord",
  capabilities: DISCORD_PROVIDER_CAPABILITIES,
  isConfigured: isDiscordConfigured,
  getRootTarget: () => {
    const guildId = getDiscordGuildId();
    return guildId === null ? null : guildTarget(guildId);
  },
  getHealth: getDiscordHealth,
  listTargets,
  scan: scanDiscord,
  execute: executeDiscordOperation,
  readLiveState: readDiscordLiveState,
  defaultRules,
  targetHasElevatedPermissions: hasElevatedPermissions,
};
