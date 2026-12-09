import { IntegrationAccountsSection } from "@/components/access/settings/integration-sections";
import { GithubAccountsExtras } from "@/components/github/github-accounts-extras";

export default function GithubAccountsPage() {
  return (
    <div className="space-y-6">
      <GithubAccountsExtras />
      <IntegrationAccountsSection provider="github" />
    </div>
  );
}
