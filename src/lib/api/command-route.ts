import { NextResponse } from "next/server";

import { authenticateApiKey } from "./authenticate";
import type { WriteCommand } from "./commands/define";
import { API_ERROR_STATUS } from "./errors";
import { executeCommand } from "./execute-command";

const MAX_BODY_BYTES = 256 * 1024;

type Body =
  { ok: true; value: unknown } | { ok: false; response: NextResponse };

function refuse(status: number, error: string): Body {
  return {
    ok: false,
    response: NextResponse.json({ code: "invalid", error }, { status }),
  };
}

/** The body as text, or null as soon as it exceeds the limit. */
async function readLimited(request: Request): Promise<string | null> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body?.getReader();
  for (;;) {
    const part = await reader?.read();
    if (part === undefined || part.done) {
      return Buffer.concat(chunks).toString("utf8");
    }
    size += part.value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader?.cancel();
      return null;
    }
    chunks.push(part.value);
  }
}

async function readBody(request: Request): Promise<Body> {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
    return refuse(413, "Przesłane dane są zbyt duże.");
  }
  const text = await readLimited(request);
  if (text === null) {
    return refuse(413, "Przesłane dane są zbyt duże.");
  }
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return refuse(400, "Treść żądania nie jest poprawnym JSON-em.");
  }
}

/**
 * Serves a command as a REST endpoint. IDs from the path are merged into the
 * body, which must not repeat them.
 *
 * Responses: the saved record (201 when creating, otherwise 200), or 428 with
 * the platform changes to confirm, when nothing has been saved yet.
 */
export async function handleCommand(
  request: Request,
  command: WriteCommand,
  resource: string,
  pathInput: Record<string, string> = {},
): Promise<NextResponse> {
  const auth = await authenticateApiKey(request, resource);
  if (!auth.ok) {
    return auth.response;
  }
  const body = await readBody(request);
  if (!body.ok) {
    return body.response;
  }
  const isObject =
    typeof body.value === "object" &&
    body.value !== null &&
    !Array.isArray(body.value);
  const repeated = isObject
    ? Object.keys(pathInput).find((name) =>
        Object.hasOwn(body.value as object, name),
      )
    : undefined;
  if (repeated !== undefined) {
    return NextResponse.json(
      {
        code: "invalid",
        error: `Pole ${repeated} podaj tylko w adresie, nie w treści żądania.`,
      },
      { status: 400 },
    );
  }

  const execution = await executeCommand(command, {
    key: auth.key,
    source: "api",
    input: isObject ? { ...(body.value as object), ...pathInput } : body.value,
  });
  if (!execution.ok) {
    return NextResponse.json(execution.error, {
      status: API_ERROR_STATUS[execution.error.code],
    });
  }
  const status =
    execution.result.status === "confirmation_required"
      ? 428
      : command.idField === null
        ? 201
        : 200;
  return NextResponse.json(execution.result, { status });
}
