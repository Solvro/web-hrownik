import { and, eq } from "drizzle-orm";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { db } from "@/db";
import { externalAccount, externalMembership } from "@/db/schema/access";
import { memberEmail } from "@/db/schema/members";
import { env } from "@/env";
import { listIntegrationProviders } from "@/lib/access/views";
import { isGithubOAuthConfigured } from "@/lib/github-oauth";

interface ChecklistItem {
  key: string;
  text: string;
  action?: { label: string; href: string; external?: boolean };
}

/** First-login checklist: only the steps that still apply to this member. */
export async function OnboardingChecklist({
  memberId,
  status,
}: {
  memberId: string;
  status: string;
}) {
  if (status === "inactive") {
    return null;
  }
  const providers = listIntegrationProviders().map(({ key }) => key);
  const [accounts, emails] = await Promise.all([
    db.query.externalAccount.findMany({
      where: eq(externalAccount.memberId, memberId),
      columns: { id: true, provider: true },
    }),
    db.query.memberEmail.findMany({
      where: eq(memberEmail.memberId, memberId),
      columns: { email: true },
    }),
  ]);
  const githubAccount = accounts.find(({ provider }) => provider === "github");
  const items: ChecklistItem[] = [];

  if (githubAccount === undefined && isGithubOAuthConfigured()) {
    items.push({
      key: "github",
      text: "Połącz swoje konto GitHub.",
      action: { label: "Połącz GitHub", href: "/api/v1/github/oauth/start" },
    });
  }
  if (githubAccount !== undefined && env.GITHUB_ORG !== undefined) {
    const invited = await db.query.externalMembership.findFirst({
      where: and(
        eq(externalMembership.externalAccountId, githubAccount.id),
        eq(externalMembership.targetKind, "github_org"),
        eq(externalMembership.state, "invited"),
      ),
      columns: { id: true },
    });
    if (invited !== undefined) {
      items.push({
        key: "org-invite",
        text: "Przyjmij zaproszenie do organizacji na GitHubie.",
        action: {
          label: "Otwórz zaproszenie",
          href: `https://github.com/orgs/${env.GITHUB_ORG}/invitation`,
          external: true,
        },
      });
    }
  }
  if (
    providers.includes("discord") &&
    !accounts.some(({ provider }) => provider === "discord")
  ) {
    items.push({
      key: "discord",
      text: "Dołącz do serwera Discord KN Solvro. Zaproszenie wysyła zarząd.",
    });
  }
  if (!emails.some(({ email }) => email.toLowerCase().endsWith("pwr.edu.pl"))) {
    items.push({
      key: "student-email",
      text: "Dodaj studencki adres e-mail (pwr.edu.pl) do swojego profilu.",
      action: { label: "Mój profil", href: `/members/${memberId}` },
    });
  }

  if (items.length === 0) {
    return null;
  }
  return (
    <Card size="sm" className="max-w-xl">
      <CardHeader>
        <CardTitle>Dokończ onboarding</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="space-y-3 text-sm">
          {items.map((item) => (
            <li
              key={item.key}
              className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
            >
              <span>{item.text}</span>
              {item.action === undefined ? null : (
                <Button asChild size="sm" variant="outline">
                  {item.action.external === true ||
                  item.action.href.startsWith("/api/") ? (
                    <a href={item.action.href}>{item.action.label}</a>
                  ) : (
                    <Link href={item.action.href}>{item.action.label}</Link>
                  )}
                </Button>
              )}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
