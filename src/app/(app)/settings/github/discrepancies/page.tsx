import { IntegrationDiscrepanciesSection } from "@/components/access/settings/integration-sections";
import { parseDiscrepancyArea } from "@/lib/access/discrepancy-area";

export default async function GithubDiscrepanciesPage({
  searchParams,
}: {
  searchParams: Promise<{ area?: string }>;
}) {
  const { area } = await searchParams;
  return (
    <div className="space-y-6">
      <IntegrationDiscrepanciesSection
        provider="github"
        area={parseDiscrepancyArea(area)}
      />
    </div>
  );
}
