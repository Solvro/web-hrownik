import {
  DiscordRolesSection,
  IntegrationRulesSection,
} from "@/components/access/settings/integration-sections";

export default function Page() {
  return (
    <div className="space-y-8">
      <IntegrationRulesSection provider="discord" />
      <DiscordRolesSection />
    </div>
  );
}
