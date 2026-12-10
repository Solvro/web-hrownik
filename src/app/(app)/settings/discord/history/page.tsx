import { IntegrationHistorySection } from "@/components/access/settings/integration-sections";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ historia?: string }>;
}) {
  const { historia } = await searchParams;
  const page = Number(historia);
  return (
    <IntegrationHistorySection
      provider="discord"
      page={Number.isFinite(page) && page > 0 ? page : 1}
    />
  );
}
