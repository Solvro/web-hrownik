import { IntegrationHistorySection } from "@/components/access/settings/integration-sections";

export default async function GithubHistoryPage({
  searchParams,
}: {
  searchParams: Promise<{ historia?: string }>;
}) {
  const { historia } = await searchParams;
  return (
    <div className="space-y-6">
      <IntegrationHistorySection
        provider="github"
        page={Number(historia) || 1}
      />
    </div>
  );
}
