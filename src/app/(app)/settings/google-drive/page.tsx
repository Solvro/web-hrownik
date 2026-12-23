import { IntegrationOverviewSection } from "@/components/access/settings/integration-sections";
import { DriveSetup } from "@/components/google-drive/drive-setup";

export default function Page() {
  return (
    <div className="space-y-4">
      <IntegrationOverviewSection provider="google_drive" />
      <DriveSetup />
    </div>
  );
}
