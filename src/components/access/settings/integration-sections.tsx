import { asc, eq } from "drizzle-orm";
import Link from "next/link";

import { AccessEventLog } from "@/components/access/access-event-log";
import { AccessExceptionsTable } from "@/components/access/access-exceptions-table";
import { AccessRulesTable } from "@/components/access/access-rules-table";
import { DefaultRuleSuggestions } from "@/components/access/default-rule-suggestions";
import { DiscordRolesOverview } from "@/components/access/discord-roles-overview";
import { DiscrepancyTable } from "@/components/access/discrepancy-table";
import { ExternalAccountsTable } from "@/components/access/external-accounts-table";
import { IntegrationHealthCard } from "@/components/access/integration-health-card";
import { OpenOperationsList } from "@/components/access/open-operations-list";
import { db } from "@/db";
import { externalAccount } from "@/db/schema/access";
import { member } from "@/db/schema/members";
import { listMissingDefaultRules } from "@/lib/access/default-rules";
import type { DiscrepancyArea } from "@/lib/access/discrepancy-area";
import { historyHref } from "@/lib/access/history-filter";
import type { AccessProviderKey } from "@/lib/access/types";
import {
  listAccessEvents,
  listAccessExceptions,
  listAccessRules,
  listAccessTargets,
  listExternalAccounts,
  listOpenOperations,
  listTargetDelegations,
  loadDiscrepancyView,
  loadMemberNames,
  loadSubjectOptions,
  loadTargetLabels,
} from "@/lib/access/views";
import { getCurrentMember } from "@/lib/current-member";
import type { MemberPermissions } from "@/lib/permissions";
import { can, getMemberPermissions } from "@/lib/permissions";

/*
 * Building blocks of the per-platform settings pages
 * (`/settings/discord/*`, `/settings/github/*`, …). Each section loads its
 * own data and checks permissions, so a page only passes the provider key.
 */

async function viewerPermissions(): Promise<MemberPermissions | null> {
  const current = await getCurrentMember();
  return current === null ? null : getMemberPermissions(current.id);
}

function NoAccess() {
  return (
    <p className="text-muted-foreground text-sm">
      Nie masz uprawnień do podglądu integracji.
    </p>
  );
}

async function memberOptions() {
  return db
    .select({
      id: member.id,
      fullName: member.fullName,
      discordHandleHint: member.discordHandleHint,
      githubUsername: member.githubUsername,
    })
    .from(member)
    .orderBy(asc(member.fullName));
}

/** Where each platform's rules are edited. */
const MAPPINGS_PAGES: Partial<Record<AccessProviderKey, string>> = {
  discord: "/settings/discord/mappings",
  github: "/settings/github/teams",
  google_drive: "/settings/google-drive/mappings",
};

/** „Przegląd": health, last scan with „Skanuj teraz", discrepancy counts. */
export async function IntegrationOverviewSection({
  provider,
}: {
  provider: AccessProviderKey;
}) {
  const permissions = await viewerPermissions();
  if (permissions === null || !can(permissions, "integrations", "read")) {
    return <NoAccess />;
  }
  const missing = await listMissingDefaultRules(permissions, provider);
  const mappingsHref = MAPPINGS_PAGES[provider];
  return (
    <div className="space-y-3">
      <IntegrationHealthCard provider={provider} permissions={permissions} />
      {missing.length === 0 || mappingsHref === undefined ? null : (
        <p className="text-muted-foreground text-sm">
          Brakuje części domyślnych reguł dostępu.{" "}
          <Link href={mappingsHref} className="text-foreground underline">
            Przejrzyj propozycje
          </Link>
        </p>
      )}
    </div>
  );
}

/** „Rozbieżności": every visible discrepancy with suggested actions. */
export async function IntegrationDiscrepanciesSection({
  provider,
  area = null,
}: {
  provider: AccessProviderKey;
  area?: DiscrepancyArea | null;
}) {
  const permissions = await viewerPermissions();
  if (permissions === null) {
    return <NoAccess />;
  }
  const { discrepancies, labels } = await loadDiscrepancyView(permissions, {
    provider,
  });
  return (
    <DiscrepancyTable
      key={area ?? "all"}
      initialArea={area}
      discrepancies={discrepancies.filter(
        ({ kind }) => kind !== "unknown_account",
      )}
      labels={labels}
      canApply={
        can(permissions, "integrations", "write") ||
        permissions.leadProjectIds.length > 0
      }
      canConfigure={can(permissions, "integrations", "write")}
      canLink={can(permissions, "integrations", "write")}
    />
  );
}

/** „Konta spoza HRownika": unknown and ignored accounts. */
export async function IntegrationAccountsSection({
  provider,
}: {
  provider: AccessProviderKey;
}) {
  const permissions = await viewerPermissions();
  if (permissions === null || !can(permissions, "integrations", "read")) {
    return <NoAccess />;
  }
  const [accounts, members, targets, exceptionTargets, providerAccounts] =
    await Promise.all([
      listExternalAccounts(provider, permissions),
      memberOptions(),
      loadTargetLabels(provider),
      listAccessTargets(provider),
      db
        .select({ memberId: externalAccount.memberId })
        .from(externalAccount)
        .where(eq(externalAccount.provider, provider)),
    ]);
  const linkedMemberIds = providerAccounts.flatMap(({ memberId }) =>
    memberId === null ? [] : [memberId],
  );
  return (
    <ExternalAccountsTable
      provider={provider}
      accounts={accounts}
      members={members}
      linkedMemberIds={linkedMemberIds}
      labels={{ targets }}
      canEdit={can(permissions, "integrations", "write")}
      exceptions={{ provider, targets: exceptionTargets }}
    />
  );
}

/** „Reguły": rules with delegation, editable by the board. */
export async function IntegrationRulesSection({
  provider,
}: {
  provider: AccessProviderKey;
}) {
  const permissions = await viewerPermissions();
  if (permissions === null || !can(permissions, "integrations", "read")) {
    return <NoAccess />;
  }
  const [rules, targets, subjects, delegations, missing] = await Promise.all([
    listAccessRules(permissions, provider),
    listAccessTargets(provider),
    loadSubjectOptions(),
    listTargetDelegations(permissions, provider),
    listMissingDefaultRules(permissions, provider),
  ]);
  return (
    <div className="space-y-4">
      <DefaultRuleSuggestions rules={missing} />
      <AccessRulesTable
        provider={provider}
        rules={rules}
        targets={targets}
        subjects={subjects}
        delegations={delegations}
        canEdit={can(permissions, "integrations", "write")}
      />
    </div>
  );
}

/** Every role of the Discord server: manageable by the bot, covered by a rule. */
export async function DiscordRolesSection() {
  const permissions = await viewerPermissions();
  if (permissions === null || !can(permissions, "integrations", "read")) {
    return null;
  }
  const [rules, targets] = await Promise.all([
    listAccessRules(permissions, "discord"),
    listAccessTargets("discord"),
  ]);
  const mapped = new Set(
    rules.flatMap((rule) =>
      rule.targetKind === "discord_role" ? [rule.targetId] : [],
    ),
  );
  return (
    <DiscordRolesOverview
      roles={targets
        .filter((target) => target.kind === "discord_role" && !target.deleted)
        .map((target) => ({
          id: target.externalId,
          name: target.label,
          manageable: target.manageable,
          mapped: mapped.has(target.externalId),
        }))}
    />
  );
}

/** „Wyjątki": kept and withheld accesses with reasons. */
export async function IntegrationExceptionsSection({
  provider,
}: {
  provider: AccessProviderKey;
}) {
  const permissions = await viewerPermissions();
  if (permissions === null || !can(permissions, "integrations", "read")) {
    return <NoAccess />;
  }
  const [exceptions, targets, members] = await Promise.all([
    listAccessExceptions(permissions, provider),
    listAccessTargets(provider),
    memberOptions(),
  ]);
  return (
    <AccessExceptionsTable
      provider={provider}
      exceptions={exceptions}
      targets={targets}
      members={members}
      canEdit={can(permissions, "integrations", "write")}
    />
  );
}

const HISTORY_PAGE_SIZE = 25;

/** „Historia": operations awaiting a retry and the audit log. `page` comes from `?historia=`. */
export async function IntegrationHistorySection({
  provider,
  page = 1,
  memberId,
}: {
  provider: AccessProviderKey;
  page?: number;
  /** Only this person's operations; comes from `?osoba=`. */
  memberId?: string;
}) {
  const permissions = await viewerPermissions();
  if (permissions === null || !can(permissions, "integrations", "read")) {
    return <NoAccess />;
  }
  const currentPage = Math.max(1, Math.floor(page));
  const [operations, events] = await Promise.all([
    listOpenOperations(permissions, provider, memberId),
    listAccessEvents(permissions, {
      provider,
      memberId,
      page: currentPage,
      pageSize: HISTORY_PAGE_SIZE,
    }),
  ]);
  const personNames =
    memberId === undefined ? {} : await loadMemberNames([memberId]);
  const personName = memberId === undefined ? null : personNames[memberId];
  return (
    <div className="space-y-6">
      {memberId === undefined ? null : (
        <p className="text-muted-foreground flex flex-wrap items-center gap-2 text-sm">
          <span>
            Tylko operacje dotyczące: {personName ?? "nieznanej osoby"}.
          </span>
          <Link
            href={historyHref(provider)}
            className="text-foreground hover:underline"
          >
            Pokaż wszystkich
          </Link>
        </p>
      )}
      <section className="space-y-2">
        <h2 className="text-lg font-medium">Do ponowienia</h2>
        <OpenOperationsList
          operations={operations}
          canAct={can(permissions, "integrations", "write")}
        />
      </section>
      <section className="space-y-2">
        <h2 className="text-lg font-medium">Historia operacji</h2>
        <AccessEventLog
          rows={events.rows}
          total={events.total}
          page={currentPage}
          pageSize={HISTORY_PAGE_SIZE}
        />
      </section>
    </div>
  );
}
