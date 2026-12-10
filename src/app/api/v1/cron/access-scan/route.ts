import { NextResponse } from "next/server";

import { runScheduledScans } from "@/lib/access/worker";
import { authorizeCronRequest } from "@/lib/api/cron";

export async function POST(request: Request) {
  const denied = authorizeCronRequest(request);
  if (denied !== null) {
    return denied;
  }
  return NextResponse.json(await runScheduledScans());
}
