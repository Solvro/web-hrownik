/** GitHub App/service logins end with a bracketed suffix, e.g. `dependabot[bot]`. */
/** A login merely containing "bot" (e.g. "abbott") is a human. Mirrored in SQL. */
export function isBotLogin(login: string): boolean {
  return login.toLowerCase().endsWith("[bot]");
}
