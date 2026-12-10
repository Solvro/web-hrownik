import { IntegrationExceptionsSection } from "@/components/access/settings/integration-sections";

export default function GithubExceptionsPage() {
  return (
    <div className="space-y-6">
      <IntegrationExceptionsSection provider="github" />
    </div>
  );
}
