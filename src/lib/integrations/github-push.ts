interface PushRefInfo {
  ref: string;
  created?: boolean;
  deleted?: boolean;
  repository: { default_branch: string };
}

/**
 * Only commits reachable from the repository's default branch are counted
 * as activity, matching the REST backfill. Pushes to other branches, tags
 * and branch deletions are ignored.
 */
export function isDefaultBranchPush(payload: PushRefInfo): boolean {
  if (payload.deleted === true) {
    return false;
  }
  return payload.ref === `refs/heads/${payload.repository.default_branch}`;
}
