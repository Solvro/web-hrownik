import { IntegrationAccountsSection } from "@/components/access/settings/integration-sections";
import { GithubAccountsExtras } from "@/components/github/github-accounts-extras";
import { GithubSettingsNav } from "@/components/github/github-settings-nav";

export default function GithubAccountsPage() {
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">GitHub: konta bez przypisania</h1>
      <GithubSettingsNav />
      <GithubAccountsExtras />
      <IntegrationAccountsSection provider="github" />
    </div>
  );
}
