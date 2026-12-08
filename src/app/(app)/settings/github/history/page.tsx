import { IntegrationHistorySection } from "@/components/access/settings/integration-sections";
import { GithubSettingsNav } from "@/components/github/github-settings-nav";

export default async function GithubHistoryPage({
  searchParams,
}: {
  searchParams: Promise<{ historia?: string }>;
}) {
  const { historia } = await searchParams;
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">GitHub: historia</h1>
      <GithubSettingsNav />
      <IntegrationHistorySection
        provider="github"
        page={Number(historia) || 1}
      />
    </div>
  );
}
