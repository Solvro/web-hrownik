import { GithubLinkRequests } from "@/components/github/github-link-requests";
import { getCurrentMember } from "@/lib/current-member";
import { can, getMemberPermissions } from "@/lib/permissions";

/** Board-only account change requests above the account inventory. */
export async function GithubAccountsExtras() {
  const current = await getCurrentMember();
  const permissions =
    current === null ? null : await getMemberPermissions(current.id);
  if (permissions === null || !can(permissions, "integrations", "write")) {
    return null;
  }
  return (
    <div className="space-y-4">
      <GithubLinkRequests />
    </div>
  );
}
