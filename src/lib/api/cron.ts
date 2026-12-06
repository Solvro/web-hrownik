import { NextResponse } from "next/server";
import { createHash, timingSafeEqual } from "node:crypto";

import { env } from "@/env";

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

/**
 * Gates the scheduled jobs under /api/v1/cron/* behind
 * `Authorization: Bearer ${CRON_SECRET}`. Returns the error response to
 * send, or null when the request may proceed.
 */
export function authorizeCronRequest(request: Request): NextResponse | null {
  const secret = env.CRON_SECRET;
  if (secret === undefined) {
    return NextResponse.json(
      { error: "Zadania cykliczne są wyłączone: brak CRON_SECRET." },
      { status: 503 },
    );
  }
  const header = request.headers.get("authorization") ?? "";
  const [scheme, token = ""] = header.split(" ");
  // Comparing digests keeps the comparison constant-time regardless of length.
  const valid =
    scheme.toLowerCase() === "bearer" &&
    timingSafeEqual(digest(token), digest(secret));
  if (!valid) {
    return NextResponse.json(
      { error: "Nieprawidłowy token zadania cyklicznego." },
      { status: 401 },
    );
  }
  return null;
}
