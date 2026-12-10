import { AccessRulesTable } from "@/components/access/access-rules-table";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { AccessSubjectType } from "@/lib/access/types";
import {
  listAccessRules,
  listAccessTargets,
  listIntegrationProviders,
  loadSubjectOptions,
} from "@/lib/access/views";
import type { MemberPermissions } from "@/lib/permissions";
import { can } from "@/lib/permissions";

/**
 * „Dostępy" for one section/role/team/project: its rules on every
 * configured platform, edited with the same `AccessRuleDialog`. Renders
 * nothing without a configured platform or `integrations:read`.
 */
export async function SubjectAccessCard({
  subject,
  permissions,
}: {
  subject: { type: Exclude<AccessSubjectType, "member_status">; id: string };
  permissions: MemberPermissions;
}) {
  const providers = listIntegrationProviders();
  if (providers.length === 0 || !can(permissions, "integrations", "read")) {
    return null;
  }
  const subjects = await loadSubjectOptions();
  const sections = await Promise.all(
    providers.map(async (provider) => ({
      provider,
      rules: await listAccessRules(permissions, provider.key, subject),
      targets: await listAccessTargets(provider.key),
    })),
  );
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>Dostępy</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {sections.map(({ provider, rules, targets }) => (
          <section key={provider.key} className="space-y-2">
            <h3 className="font-medium">{provider.label}</h3>
            <AccessRulesTable
              provider={provider.key}
              rules={rules}
              targets={targets}
              subjects={subjects}
              subject={subject}
              canEdit={can(permissions, "integrations", "write")}
            />
          </section>
        ))}
      </CardContent>
    </Card>
  );
}
