import { asc } from "drizzle-orm";

import { GithubLinkByLoginDialog } from "@/components/github/github-link-by-login-dialog";
import { GithubLinkRequests } from "@/components/github/github-link-requests";
import { GithubRenameProposals } from "@/components/github/github-rename-proposals";
import { db } from "@/db";
import { member } from "@/db/schema/members";
import { listGithubLoginRenames } from "@/lib/access/providers/github-identity";
import { getCurrentMember } from "@/lib/current-member";
import { can, getMemberPermissions } from "@/lib/permissions";

/** Board-only tools above the account inventory: login renames and linking by login. */
export async function GithubAccountsExtras() {
  const current = await getCurrentMember();
  const permissions =
    current === null ? null : await getMemberPermissions(current.id);
  if (permissions === null || !can(permissions, "integrations", "write")) {
    return null;
  }
  const [renames, members] = await Promise.all([
    listGithubLoginRenames(),
    db
      .select({ id: member.id, fullName: member.fullName })
      .from(member)
      .orderBy(asc(member.fullName)),
  ]);
  return (
    <div className="space-y-4">
      <div>
        <GithubLinkByLoginDialog members={members} />
      </div>
      <GithubLinkRequests />
      <GithubRenameProposals proposals={renames} />
    </div>
  );
}
