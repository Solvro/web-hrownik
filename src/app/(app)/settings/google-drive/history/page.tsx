import { IntegrationHistorySection } from "@/components/access/settings/integration-sections";
import { parseHistoryPerson } from "@/lib/access/history-filter";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ historia?: string; osoba?: string }>;
}) {
  const { historia, osoba } = await searchParams;
  const page = Number(historia);
  return (
    <IntegrationHistorySection
      provider="google_drive"
      page={Number.isFinite(page) && page > 0 ? page : 1}
      memberId={parseHistoryPerson(osoba)}
    />
  );
}
