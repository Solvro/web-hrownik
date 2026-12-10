import type { AccessProviderKey } from "../types";
import { builtInProviders } from "./index";
import type { AccessProvider } from "./types";

const providers = new Map<AccessProviderKey, AccessProvider>(
  builtInProviders.map((provider) => [provider.key, provider]),
);

export function registerAccessProvider(provider: AccessProvider): void {
  providers.set(provider.key, provider);
}

/** For tests that register a fake provider. */
export function unregisterAccessProvider(key: AccessProviderKey): void {
  providers.delete(key);
}

export function getAccessProvider(
  key: AccessProviderKey,
): AccessProvider | null {
  return providers.get(key) ?? null;
}

export function listAccessProviders(): AccessProvider[] {
  return [...providers.values()];
}
