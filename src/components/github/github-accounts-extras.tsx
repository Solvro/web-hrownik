import { GithubLinkRequests } from "@/components/github/github-link-requests";
import { GithubRenameProposals } from "@/components/github/github-rename-proposals";
import { listGithubLoginRenames } from "@/lib/access/providers/github-identity";
import { getCurrentMember } from "@/lib/current-member";
import { can, getMemberPermissions } from "@/lib/permissions";

/** Board-only link requests and login renames above the account inventory. */
export async function GithubAccountsExtras() {
  const current = await getCurrentMember();
  const permissions =
    current === null ? null : await getMemberPermissions(current.id);
  if (permissions === null || !can(permissions, "integrations", "write")) {
    return null;
  }
  const renames = await listGithubLoginRenames();
  return (
    <div className="space-y-4">
      <GithubLinkRequests />
      <GithubRenameProposals proposals={renames} />
    </div>
  );
}
