import { db } from "@/db";
import { apiKey } from "@/db/schema/api-keys";
import {
  generateApiKeySecret,
  getApiKeyDisplayPrefix,
  hashApiKeySecret,
} from "@/lib/api-keys";
import type { ApiKeyAccess } from "@/lib/schemas/api-keys";

/** A key owned by the member; returns its raw secret. */
export async function createTestApiKey(
  ownerMemberId: string | null,
  access: ApiKeyAccess,
): Promise<string> {
  const secret = generateApiKeySecret();
  await db.insert(apiKey).values({
    name: `Test ${access}`,
    keyHash: hashApiKeySecret(secret),
    keyPrefix: getApiKeyDisplayPrefix(secret),
    access,
    createdByMemberId: ownerMemberId,
  });
  return secret;
}

export function apiRequest(
  path: string,
  options: { secret?: string; method?: string; body?: unknown } = {},
): Request {
  const { secret, method = "GET", body } = options;
  return new Request(`http://localhost/api/v1${path}`, {
    method,
    headers: {
      ...(secret === undefined ? {} : { authorization: `Bearer ${secret}` }),
      "content-type": "application/json",
    },
    body:
      body === undefined
        ? undefined
        : typeof body === "string"
          ? body
          : JSON.stringify(body),
  });
}

/** Route context of a dynamic `[id]` segment. */
export function routeContext(id: string) {
  return { params: Promise.resolve({ id }) };
}
