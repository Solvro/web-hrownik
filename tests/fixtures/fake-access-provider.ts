/* eslint-disable @typescript-eslint/require-await -- an in-memory implementation of an async interface */
import { ROOT_TARGET_KIND, isRootTarget } from "@/lib/access/catalog";
import type {
  AccessProvider,
  ExecutableOperation,
  OperationResult,
  ScanResult,
  ScannedAccount,
  ScannedMembership,
  ScannedTarget,
} from "@/lib/access/providers/types";
import type {
  AccessProviderKey,
  AccessTargetKind,
  TargetRef,
} from "@/lib/access/types";

import { DISCORD_CAPABILITIES, GITHUB_CAPABILITIES } from "./access";

export interface FakePlatform {
  accounts: ScannedAccount[];
  memberships: ScannedMembership[];
  targets: ScannedTarget[];
  /** Passed to the scan result; omit to derive from `targets`. */
  scannedTargetKinds?: AccessTargetKind[];
}

export interface FakeProvider extends AccessProvider {
  platform: FakePlatform;
  root: TargetRef;
  configured: boolean;
  /** Makes the next scans throw (a partial scan that must not be published). */
  scanError: Error | null;
  executed: ExecutableOperation[];
  scans: number;
  /** Overrides the result of matching operations (checked before applying). */
  respond: (operation: ExecutableOperation) => OperationResult | null;
}

export function scannedAccount(
  externalId: string,
  overrides: Partial<ScannedAccount> = {},
): ScannedAccount {
  return {
    externalId,
    handle: `user-${externalId}`,
    displayName: null,
    avatarUrl: null,
    isBot: false,
    isOwner: false,
    matchHints: [],
    metadata: {},
    ...overrides,
  };
}

export function scannedMembership(
  accountExternalId: string,
  target: TargetRef,
  overrides: Partial<ScannedMembership> = {},
): ScannedMembership {
  return {
    accountExternalId,
    targetKind: target.kind,
    targetId: target.id,
    state: "member",
    level: null,
    externalRef: null,
    expiresAt: null,
    detail: null,
    ...overrides,
  };
}

function applyOperation(
  platform: FakePlatform,
  operation: ExecutableOperation,
): OperationResult {
  const accountId = operation.account?.externalId;
  if (accountId === undefined) {
    // Discord-style invite for a member without a linked account.
    return {
      status: "succeeded",
      inviteUrl: `https://discord.gg/fake-${operation.id}`,
    };
  }
  const sameTarget = (membership: ScannedMembership) =>
    membership.accountExternalId === accountId &&
    membership.targetKind === operation.target.kind &&
    membership.targetId === operation.target.id;
  const others = platform.memberships.filter(
    (membership) => !sameTarget(membership),
  );

  switch (operation.kind) {
    case "remove_from_platform": {
      platform.memberships = platform.memberships.filter(
        (membership) => membership.accountExternalId !== accountId,
      );
      return { status: "succeeded" };
    }
    case "remove":
    case "cancel_invite": {
      platform.memberships = others;
      return { status: "succeeded" };
    }
    case "invite": {
      platform.memberships = [
        ...others,
        scannedMembership(accountId, operation.target, { state: "invited" }),
      ];
      return {
        status: "succeeded",
        membership: {
          state: "invited",
          externalRef: `invitation-${accountId}`,
        },
      };
    }
    case "add":
    case "set_level": {
      platform.memberships = [
        ...others,
        scannedMembership(accountId, operation.target, {
          level: operation.level,
        }),
      ];
      return { status: "succeeded" };
    }
    case "set_target_permission": {
      return { status: "succeeded" };
    }
  }
}

/**
 * An in-memory platform. Operations change `platform` the way the real
 * platform would, so a following scan observes them.
 */
export function createFakeProvider(
  key: AccessProviderKey = "discord",
  rootId = key === "discord" ? "guild" : "Solvro",
): FakeProvider {
  const root: TargetRef = {
    provider: key,
    kind: ROOT_TARGET_KIND[key] ?? "drive",
    id: rootId,
  };

  const fake: FakeProvider = {
    key,
    label: key === "discord" ? "Discord" : "GitHub",
    capabilities:
      key === "discord" ? DISCORD_CAPABILITIES : GITHUB_CAPABILITIES,
    platform: { accounts: [], memberships: [], targets: [] },
    root,
    configured: true,
    scanError: null,
    executed: [],
    scans: 0,
    respond: () => null,
    isConfigured: () => fake.configured,
    getRootTarget: () => root,
    getHealth: async () => ({ status: "ok", checks: [], warnings: [] }),
    listTargets: async (kind) =>
      fake.platform.targets.filter((target) => target.kind === kind),
    scan: async (scope): Promise<ScanResult> => {
      fake.scans += 1;
      if (fake.scanError !== null) {
        throw fake.scanError;
      }
      const included = (externalId: string) =>
        scope.kind === "full" || scope.externalIds.includes(externalId);
      return structuredClone({
        accounts: fake.platform.accounts.filter(({ externalId }) =>
          included(externalId),
        ),
        memberships: fake.platform.memberships.filter(({ accountExternalId }) =>
          included(accountExternalId),
        ),
        targets: fake.platform.targets,
        scannedTargetKinds: fake.platform.scannedTargetKinds,
        stats: { fake: 1 },
      });
    },
    execute: async (operation) => {
      fake.executed.push(operation);
      return (
        fake.respond(operation) ?? applyOperation(fake.platform, operation)
      );
    },
    defaultRules: () => [
      {
        subjectType: "member_status",
        subjectId: null,
        statuses: ["new", "active", "honorary"],
        target: root,
        targetLabel: rootId,
        level: null,
      },
    ],
    targetHasElevatedPermissions: (target) =>
      !isRootTarget(target.target) && target.metadata.elevated === true,
  };
  return fake;
}
