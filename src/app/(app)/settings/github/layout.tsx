import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { ProviderSubnav } from "@/components/access/settings/provider-subnav";
import { getCurrentMember } from "@/lib/current-member";
import { can, getMemberPermissions } from "@/lib/permissions";

const BASE = "/settings/github";

const discrepanciesTab = {
  href: `${BASE}/discrepancies`,
  label: "Rozbieżności",
};

// Everything but the discrepancies is for the board.
const boardItems = [
  { href: BASE, label: "Przegląd" },
  discrepanciesTab,
  { href: `${BASE}/teams`, label: "Zespoły" },
  { href: `${BASE}/accounts`, label: "Konta bez przypisania" },
  { href: `${BASE}/contributors`, label: "Kontrybutorzy" },
  { href: `${BASE}/repositories`, label: "Repozytoria" },
  { href: `${BASE}/project-repos`, label: "Repozytoria projektów" },
  { href: `${BASE}/exceptions`, label: "Wyjątki" },
  { href: `${BASE}/history`, label: "Historia" },
];

export default async function GithubSettingsLayout({
  children,
}: {
  children: ReactNode;
}) {
  const current = await getCurrentMember();
  const permissions =
    current === null ? null : await getMemberPermissions(current.id);
  const isBoardViewer =
    permissions !== null && can(permissions, "integrations", "read");
  const isLead = permissions !== null && permissions.leadProjectIds.length > 0;
  if (!isBoardViewer && !isLead) {
    notFound();
  }
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">GitHub</h1>
      <ProviderSubnav items={isBoardViewer ? boardItems : [discrepanciesTab]} />
      {children}
    </div>
  );
}
