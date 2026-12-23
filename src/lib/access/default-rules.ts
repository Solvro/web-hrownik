import { and, eq, like } from "drizzle-orm";

import { db } from "@/db";
import { accessEvent, accessRule, accessTarget } from "@/db/schema/access";
import type { MemberPermissions } from "@/lib/permissions";
import { can } from "@/lib/permissions";
import type { AccessRuleFormValues } from "@/lib/schemas/access";

import { getAccessProvider } from "./providers/registry";
import type { DefaultAccessRule } from "./providers/types";
import { STATUS_RULE_DETAIL_PREFIX } from "./rules";
import type { AccessProviderKey } from "./types";

/**
 * A status rule for the target exists, or the board deleted one (only the
 * audit log remembers that).
 */
async function isDecided({ target }: DefaultAccessRule): Promise<boolean> {
  const [existing, deleted, gone] = await Promise.all([
    db.$count(
      accessRule,
      and(
        eq(accessRule.provider, target.provider),
        eq(accessRule.subjectType, "member_status"),
        eq(accessRule.targetKind, target.kind),
        eq(accessRule.targetId, target.id),
      ),
    ),
    db.$count(
      accessEvent,
      and(
        eq(accessEvent.provider, target.provider),
        eq(accessEvent.action, "rule.delete"),
        eq(accessEvent.targetKind, target.kind),
        eq(accessEvent.targetId, target.id),
        like(accessEvent.detail, `${STATUS_RULE_DETAIL_PREFIX}%`),
      ),
    ),
    db.query.accessTarget.findFirst({
      where: and(
        eq(accessTarget.provider, target.provider),
        eq(accessTarget.kind, target.kind),
        eq(accessTarget.externalId, target.id),
      ),
      columns: { deletedAt: true },
    }),
  ]);
  return existing > 0 || deleted > 0 || (gone?.deletedAt ?? null) !== null;
}

/**
 * Default rules of the platform the board hasn't decided about yet, ready
 * for the rule-saving action. Only for those who can save them.
 */
export async function listMissingDefaultRules(
  permissions: MemberPermissions,
  providerKey: AccessProviderKey,
): Promise<AccessRuleFormValues[]> {
  const provider = getAccessProvider(providerKey);
  if (
    provider?.isConfigured() !== true ||
    !can(permissions, "integrations", "write")
  ) {
    return [];
  }
  const defaults = await provider.defaultRules();
  const decided = await Promise.all(
    defaults.map(async (rule) => isDecided(rule)),
  );
  return defaults
    .filter((_, index) => !decided[index])
    .map((rule) => ({
      provider: providerKey,
      subjectType: rule.subjectType,
      subjectId: rule.subjectId ?? "",
      statuses: rule.statuses ?? [],
      targetKind: rule.target.kind,
      targetId: rule.target.id,
      targetLabel: rule.targetLabel,
      accessLevel: rule.level ?? "",
    }));
}
