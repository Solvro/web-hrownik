import { IntegrationExceptionsSection } from "@/components/access/settings/integration-sections";
import { GithubSettingsNav } from "@/components/github/github-settings-nav";

export default function GithubExceptionsPage() {
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">GitHub: wyjątki</h1>
      <GithubSettingsNav />
      <IntegrationExceptionsSection provider="github" />
    </div>
  );
}
