import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { ProviderSubnav } from "@/components/access/settings/provider-subnav";
import { getCurrentMember } from "@/lib/current-member";
import { can, getMemberPermissions } from "@/lib/permissions";

const BASE = "/settings/discord";

const items = [
  { href: BASE, label: "Przegląd" },
  { href: `${BASE}/discrepancies`, label: "Rozbieżności" },
  { href: `${BASE}/accounts`, label: "Konta bez przypisania" },
  { href: `${BASE}/mappings`, label: "Mapowania ról" },
  { href: `${BASE}/exceptions`, label: "Wyjątki" },
  { href: `${BASE}/history`, label: "Historia" },
];

export default async function DiscordSettingsLayout({
  children,
}: {
  children: ReactNode;
}) {
  const current = await getCurrentMember();
  const permissions =
    current === null ? null : await getMemberPermissions(current.id);
  if (permissions === null || !can(permissions, "integrations", "read")) {
    notFound();
  }
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Discord</h1>
      <ProviderSubnav items={items} />
      {children}
    </div>
  );
}
