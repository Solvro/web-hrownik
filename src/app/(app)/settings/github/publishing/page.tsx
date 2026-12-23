import { Suspense } from "react";

import { OrgPublishingList } from "@/components/publishing/org-publishing-list";
import { Skeleton } from "@/components/ui/skeleton";
import { getCurrentMember } from "@/lib/current-member";
import { isGithubConfigured } from "@/lib/integrations/github";
import { can, getMemberPermissions } from "@/lib/permissions";

export default async function PublishingPage() {
  const current = await getCurrentMember();
  const permissions =
    current === null ? null : await getMemberPermissions(current.id);
  if (
    current === null ||
    permissions === null ||
    !can(permissions, "integrations", "write")
  ) {
    return (
      <p className="text-muted-foreground text-sm">
        Tylko zarząd może publikować dane organizacji.
      </p>
    );
  }
  if (!isGithubConfigured()) {
    return (
      <p className="text-muted-foreground text-sm">
        Integracja z GitHubem nie jest skonfigurowana.
      </p>
    );
  }
  return (
    <Suspense fallback={<Skeleton className="h-40 w-full" />}>
      <OrgPublishingList memberId={current.id} />
    </Suspense>
  );
}
