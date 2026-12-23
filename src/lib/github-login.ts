/**
 * GitHub App logins end with `[bot]`, e.g. `dependabot[bot]`. A login merely
 * containing "bot" (e.g. "abbott") is a person. `getContributorRanking` has the
 * same rule in SQL.
 */
export function isBotLogin(login: string): boolean {
  return login.toLowerCase().endsWith("[bot]");
}
