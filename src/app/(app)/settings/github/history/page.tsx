import { IntegrationHistorySection } from "@/components/access/settings/integration-sections";
import { parseHistoryPerson } from "@/lib/access/history-filter";

export default async function GithubHistoryPage({
  searchParams,
}: {
  searchParams: Promise<{ historia?: string; osoba?: string }>;
}) {
  const { historia, osoba } = await searchParams;
  return (
    <div className="space-y-6">
      <IntegrationHistorySection
        provider="github"
        page={Number(historia) || 1}
        memberId={parseHistoryPerson(osoba)}
      />
    </div>
  );
}
