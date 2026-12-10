import { NextResponse } from "next/server";
import crypto from "node:crypto";

import { env } from "@/env";
import { handleGithubWebhook } from "@/lib/integrations/github-webhooks";

function verifySignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string,
): boolean {
  if (signatureHeader === null) {
    return false;
  }
  const expected = `sha256=${crypto.createHmac("sha256", secret).update(rawBody).digest("hex")}`;
  const expectedBuffer = Buffer.from(expected);
  const actualBuffer = Buffer.from(signatureHeader);
  return (
    expectedBuffer.length === actualBuffer.length &&
    crypto.timingSafeEqual(expectedBuffer, actualBuffer)
  );
}

export async function POST(request: Request) {
  if (env.GITHUB_WEBHOOK_SECRET === undefined) {
    return NextResponse.json(
      { error: "GITHUB_WEBHOOK_SECRET is not configured on the server." },
      { status: 501 },
    );
  }

  const rawBody = await request.text();
  const signature = request.headers.get("x-hub-signature-256");
  if (!verifySignature(rawBody, signature, env.GITHUB_WEBHOOK_SECRET)) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  const event = request.headers.get("x-github-event") ?? "";
  const payload: unknown = JSON.parse(rawBody);

  try {
    await handleGithubWebhook(event, payload);
  } catch (error) {
    // Only the event name and the error: payloads can hold personal data.
    console.error(`[github-webhook] ${event} handler failed:`, error);
    return NextResponse.json({ error: "Handler failed" }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
