import { importDirectusTeam } from "@/lib/member-import/directus-team";
import type { DirectusTeamMember } from "@/lib/member-import/directus-team";

const DIRECTUS_URL =
  process.env.DIRECTUS_TEAM_URL ??
  "https://cms.solvro.pl/items/Team?limit=-1&fields=name,subtitle,photo,sociale.link";

async function main() {
  const response = await fetch(DIRECTUS_URL);
  if (!response.ok) {
    throw new Error(
      `Directus request failed: ${response.status} ${response.statusText}`,
    );
  }
  const payload = (await response.json()) as { data?: DirectusTeamMember[] };
  const summary = await importDirectusTeam(payload.data ?? [], {
    dryRun: process.argv.includes("--dry-run"),
    grantConsent: process.argv.includes("--grant-consent"),
    force: process.argv.includes("--force"),
  });
  console.debug(JSON.stringify(summary, null, 2));
}

await main();
process.exit(0); // eslint-disable-line unicorn/no-process-exit
