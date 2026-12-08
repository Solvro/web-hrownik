import { IntegrationDiscrepanciesSection } from "@/components/access/settings/integration-sections";
import { GithubSettingsNav } from "@/components/github/github-settings-nav";

export default function GithubDiscrepanciesPage() {
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">GitHub: rozbieżności</h1>
      <GithubSettingsNav />
      <IntegrationDiscrepanciesSection provider="github" />
    </div>
  );
}
