import { and, eq } from "drizzle-orm";
import { Mail, MailOpen } from "lucide-react";
import Link from "next/link";
import type { ComponentProps, ComponentType } from "react";

import { GithubIcon } from "@/components/social-icons";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { db } from "@/db";
import { externalAccount, externalMembership } from "@/db/schema/access";
import { memberEmail } from "@/db/schema/members";
import { env } from "@/env";
import { isGithubOAuthConfigured } from "@/lib/github-oauth";

interface ChecklistItem {
  key: string;
  icon: ComponentType<ComponentProps<"svg">>;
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
      icon: GithubIcon,
      text: "Połącz swoje konto GitHub",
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
        icon: MailOpen,
        text: "Przyjmij zaproszenie do organizacji na GitHubie",
        action: {
          label: "Otwórz zaproszenie",
          href: `https://github.com/orgs/${env.GITHUB_ORG}/invitation`,
          external: true,
        },
      });
    }
  }
  if (!emails.some(({ email }) => email.toLowerCase().endsWith("pwr.edu.pl"))) {
    items.push({
      key: "student-email",
      icon: Mail,
      text: "Dodaj do profilu studencki adres e-mail z końcówką pwr.edu.pl",
      action: { label: "Mój profil", href: `/members/${memberId}` },
    });
  }

  if (items.length === 0) {
    return null;
  }
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>Do zrobienia na start</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="divide-border divide-y text-sm">
          {items.map(({ key, icon: Icon, text, action }) => (
            <li
              key={key}
              className="flex flex-col gap-2 py-2 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
            >
              <span className="flex min-w-0 items-center gap-3">
                <span className="bg-muted text-muted-foreground flex size-8 shrink-0 items-center justify-center rounded-lg">
                  <Icon aria-hidden="true" className="size-4" />
                </span>
                <span className="min-w-0">{text}</span>
              </span>
              {action === undefined ? null : (
                <Button
                  asChild
                  size="sm"
                  variant="outline"
                  className="self-start sm:self-auto"
                >
                  {action.external === true ||
                  action.href.startsWith("/api/") ? (
                    <a href={action.href}>{action.label}</a>
                  ) : (
                    <Link href={action.href}>{action.label}</Link>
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
