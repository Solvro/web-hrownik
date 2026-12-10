import { NextResponse } from "next/server";

import { db } from "@/db";
import { loadGithubMemberWarnings } from "@/lib/access/providers/github-warnings";
import { getCurrentMember } from "@/lib/current-member";
import {
  getGithubUserProfile,
  isGithubConfigured,
} from "@/lib/integrations/github";
import { can, getMemberPermissions } from "@/lib/permissions";

export async function GET() {
  // The members list is open to every signed-in member; warnings are not.
  const currentMember = await getCurrentMember();
  if (currentMember === null) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const permissions = await getMemberPermissions(currentMember.id);

  if (!isGithubConfigured()) {
    return NextResponse.json({ invalidIds: [], warnings: {} });
  }

  const allMembers = await db.query.member.findMany({
    columns: { id: true, githubUsername: true },
  });

  const withGithub = allMembers.filter(
    (m): m is typeof m & { githubUsername: string } =>
      m.githubUsername !== null,
  );

  const checks = await Promise.allSettled(
    withGithub.map(async (m) => ({
      id: m.id,
      valid: (await getGithubUserProfile(m.githubUsername)) !== null,
    })),
  );

  const invalidIds = checks
    .filter(
      (r): r is PromiseFulfilledResult<{ id: string; valid: boolean }> =>
        r.status === "fulfilled" && !r.value.valid,
    )
    .map((r) => r.value.id);

  return NextResponse.json({
    invalidIds,
    warnings: can(permissions, "integrations", "read")
      ? await loadGithubMemberWarnings()
      : {},
  });
}
