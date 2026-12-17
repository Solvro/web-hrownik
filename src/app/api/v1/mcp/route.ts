import { createMcpHandler } from "@modelcontextprotocol/server";
import { NextResponse } from "next/server";

import { authenticateApiKey } from "@/lib/api/authenticate";
import { OWNERLESS_KEY_MESSAGE } from "@/lib/api/execute-command";
import type { OwnedApiKey } from "@/lib/mcp/server";
import { createHrownikMcpServer } from "@/lib/mcp/server";

const mcpHandler = createMcpHandler(
  ({ authInfo }) =>
    // Set below, after the key has been verified.
    createHrownikMcpServer(authInfo?.extra?.apiKey as OwnedApiKey),
  {
    maxRequestBodySize: 256 * 1024,
    onerror: (error) => {
      console.error("[mcp]", error);
    },
  },
);

/** MCP over stateless Streamable HTTP, with the same keys as the REST API. */
async function handle(request: Request): Promise<Response> {
  const auth = await authenticateApiKey(request, "mcp");
  if (!auth.ok) {
    auth.response.headers.set("WWW-Authenticate", 'Bearer realm="HRownik"');
    return auth.response;
  }
  const { createdByMemberId } = auth.key;
  if (createdByMemberId === null) {
    return NextResponse.json(
      { code: "forbidden", error: OWNERLESS_KEY_MESSAGE },
      { status: 403 },
    );
  }
  const apiKey: OwnedApiKey = { ...auth.key, createdByMemberId };
  return mcpHandler.fetch(request, {
    // The SDK only passes this through; the raw secret goes no further.
    authInfo: {
      token: apiKey.id,
      clientId: apiKey.id,
      scopes: [apiKey.access],
      extra: { apiKey },
    },
  });
}

// GET and DELETE belong to MCP sessions; the handler answers them with 405.
export { handle as DELETE, handle as GET, handle as POST };
