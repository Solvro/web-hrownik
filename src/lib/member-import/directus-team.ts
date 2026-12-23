import { eq } from "drizzle-orm";

import { db } from "@/db";
import { member, memberEmail } from "@/db/schema/members";

interface DirectusSocial {
  link: string;
}
export interface DirectusTeamMember {
  name: string;
  subtitle?: string | null;
  photo: string | null;
  sociale?: DirectusSocial[];
}

function normalizeName(name: string): string {
  return foldDiacritics(name).trim().toLowerCase().replaceAll(/\s+/g, " ");
}

function foldDiacritics(value: string): string {
  return value.normalize("NFD").replaceAll(/\p{Diacritic}/gu, "");
}

function stripQueryAndHash(url: string): string {
  const withoutHash = url.split("#")[0];
  return withoutHash.split("?")[0];
}

function normalizeLinkedIn(url: string): string {
  return stripQueryAndHash(url.trim()).replace(/\/$/, "");
}

function normalizeFacebook(url: string): string {
  const trimmed = url.trim().replace(/#$/, "");
  const [base, query = ""] = trimmed.split("?");
  if (query === "") {
    return base.replace(/\/$/, "");
  }
  const parameters = new URLSearchParams(query);
  const id = parameters.get("id");
  return id === null
    ? base.replace(/\/$/, "")
    : `${base.replace(/\/$/, "")}?id=${id}`;
}

function githubUsername(url: string): string | null {
  try {
    return (
      new URL(url.trim()).pathname.replace(/^\//, "").replace(/\/$/, "") || null
    );
  } catch {
    return null;
  }
}

export interface DirectusImportOptions {
  dryRun?: boolean;
  /** Also publish the people matched (they are on the website already). */
  grantConsent?: boolean;
  /** Grant even though some members have the consent already. */
  force?: boolean;
}

/** Fills empty profile fields of the members found in Directus, by name. */
export async function importDirectusTeam(
  rows: readonly DirectusTeamMember[],
  {
    dryRun = false,
    grantConsent = false,
    force = false,
  }: DirectusImportOptions,
) {
  const existingMembers = await db.query.member.findMany({
    with: { emails: true },
  });

  if (grantConsent && !force) {
    const consented = existingMembers.filter((row) => row.showOnWebsite).length;
    // Somebody uses the switch already, so a missing consent may be a choice.
    if (consented > 0) {
      throw new Error(
        `Nie włączam zgód: ${String(consented)} członków ma już włączone publikowanie, więc ktoś mógł świadomie je wyłączyć. Uruchom bez --grant-consent albo dodaj --force.`,
      );
    }
  }

  const byName = new Map<string, typeof existingMembers>();
  for (const row of existingMembers) {
    const key = normalizeName(row.fullName);
    byName.set(key, [...(byName.get(key) ?? []), row]);
  }

  let matched = 0;
  let ambiguous = 0;
  let missing = 0;
  let updated = 0;

  for (const imported of rows) {
    const namesakes = byName.get(normalizeName(imported.name)) ?? [];
    // Guessing would give one person another's links, photo or consent.
    if (namesakes.length > 1) {
      ambiguous++;
      console.warn(
        `Skipped, several members are named: ${imported.name}. Fill them in by hand.`,
      );
      continue;
    }
    const memberRow = namesakes.at(0);
    if (memberRow === undefined) {
      missing++;
      console.warn(`No member match for: ${imported.name}`);
      continue;
    }

    matched++;
    if (memberRow.fullName !== imported.name) {
      console.warn(
        `Name casing differs for ${memberRow.fullName} vs ${imported.name}`,
      );
    }

    const socials = imported.sociale ?? [];
    const patch: Partial<typeof member.$inferInsert> = {};
    // Directus Team is what the website publishes today.
    if (grantConsent && !memberRow.showOnWebsite) {
      patch.showOnWebsite = true;
    }

    let websiteSet = memberRow.websiteUrl !== null;
    for (const social of socials) {
      const rawLink = social.link.trim();
      if (rawLink.startsWith("https://www.linkedin.com")) {
        if (memberRow.linkedinUrl === null) {
          patch.linkedinUrl = normalizeLinkedIn(rawLink);
        }
        continue;
      }
      if (rawLink.startsWith("mailto:")) {
        const email = rawLink.slice("mailto:".length).trim().toLowerCase();
        if (email !== "") {
          const existingEmail = memberRow.emails.some(
            (item) => item.email.toLowerCase() === email,
          );
          if (!existingEmail && !dryRun) {
            await db
              .insert(memberEmail)
              .values({ memberId: memberRow.id, email, kind: "notification" })
              .onConflictDoNothing({ target: memberEmail.email });
          }
        }
        continue;
      }
      if (rawLink.startsWith("https://github.com")) {
        const importedUsername = githubUsername(rawLink);
        if (importedUsername !== null) {
          if (memberRow.githubUsername === null) {
            patch.githubUsername = importedUsername;
          } else if (memberRow.githubUsername !== importedUsername) {
            console.warn(
              `GitHub mismatch for ${memberRow.fullName}: saved=${memberRow.githubUsername}, imported=${importedUsername}`,
            );
          }
        }
        continue;
      }
      if (rawLink.includes("facebook.com")) {
        if (memberRow.facebookUrl === null) {
          patch.facebookUrl = normalizeFacebook(rawLink);
        }
        continue;
      }
      if (rawLink.startsWith("https://www.instagram.com")) {
        if (memberRow.instagramUrl === null) {
          patch.instagramUrl = rawLink.replace(/\/$/, "");
        }
        continue;
      }
      if (rawLink.startsWith("https://discord.com")) {
        continue;
      }
      if (memberRow.websiteUrl === null && !websiteSet) {
        patch.websiteUrl = rawLink.replace(/\/$/, "");
        websiteSet = true;
      } else {
        console.warn(
          `Extra website-like link ignored for ${memberRow.fullName}: ${rawLink}`,
        );
      }
    }

    if (imported.photo !== null && memberRow.photoUrl === null) {
      patch.photoUrl = `https://cms.solvro.pl/assets/${imported.photo}`;
    }

    if (Object.keys(patch).length > 0) {
      updated++;
      if (!dryRun) {
        await db
          .update(member)
          // Bumped so a form opened before the import can't undo it.
          .set({ ...patch, updatedAt: new Date() })
          .where(eq(member.id, memberRow.id));
      }
      console.warn(
        `${dryRun ? "Would update" : "Updated"}: ${memberRow.fullName}`,
      );
    }
  }

  return { dryRun, fetched: rows.length, matched, missing, ambiguous, updated };
}
