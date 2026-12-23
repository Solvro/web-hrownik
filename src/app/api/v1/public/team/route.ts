import { NextResponse } from "next/server";

import { authenticateApiKey } from "@/lib/api/authenticate";
import { loadPublicTeam } from "@/lib/publishing/public-team";

/** The team as the public website and docs may show it. */
export async function GET(request: Request) {
  const auth = await authenticateApiKey(request, "public/team");
  if (!auth.ok) {
    return auth.response;
  }
  return NextResponse.json({ data: await loadPublicTeam() });
}
