import { IntegrationDiscrepanciesSection } from "@/components/access/settings/integration-sections";

export default function GithubDiscrepanciesPage() {
  return (
    <div className="space-y-6">
      <IntegrationDiscrepanciesSection provider="github" />
    </div>
  );
}
