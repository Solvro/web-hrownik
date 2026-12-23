import type { PublishedPerson } from "@/db/schema/publishing";

/*
 * Markdown of the published sections. Names come from profiles and project
 * leads, so everything is escaped: nobody may inject markup, links, mentions
 * or HRownik's own markers into a repository.
 */

export interface SectionPerson {
  memberId: string;
  fullName: string;
  /** Consent to show the name and roles. */
  consent: boolean;
  /** Shown to everyone who has one: it is already public in the repository. */
  login: string | null;
  roles: string[];
}

export interface TeamSection {
  completed: boolean;
  teams: { name: string; members: SectionPerson[] }[];
}

export interface PublicProject {
  name: string;
  url: string | null;
  completed: boolean;
}

export const GENERATED_NOTE =
  "<!-- Sekcja generowana przez HRownik. Ręczne zmiany zostaną nadpisane. -->";

const EMPTY = "_Na razie nie ma nikogo do pokazania._";

// Invisible, but stops GitHub from turning the text into a link or a mention.
const BREAK = "\u2060";

export function escapeText(value: string): string {
  return value
    .replaceAll(/\s+/g, " ")
    .replaceAll(/[\p{Cc}\u200B-\u200F\u202A-\u202E\u2066-\u2069]/gu, "")
    .trim()
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll(/[\\`*_[\]|~#]/g, String.raw`\$&`)
    .replaceAll("#", `#${BREAK}`)
    .replaceAll("@", `@${BREAK}`)
    .replaceAll("://", `:${BREAK}//`)
    .replaceAll(/www\./gi, (match) => `${match.slice(0, 3)}${BREAK}.`);
}

function link(label: string, url: string | null): string {
  if (url === null || !/^https?:\/\//i.test(url) || !URL.canParse(url)) {
    return label;
  }
  const target = new URL(url).href
    .replaceAll("(", "%28")
    .replaceAll(")", "%29");
  return `[${label}](${target})`;
}

/** A list line, or nothing for a person who may not be shown at all. */
function personLine(person: SectionPerson): string | null {
  const profile =
    person.login === null ? null : `https://github.com/${person.login}`;
  if (!person.consent) {
    return person.login === null ? null : `- ${link(person.login, profile)}`;
  }
  const roles = person.roles.map((role) => escapeText(role)).join(", ");
  const name = link(escapeText(person.fullName), profile);
  return roles === "" ? `- ${name}` : `- ${name} — ${roles}`;
}

/** Who the rendered lines say something about. */
export function disclosed(people: readonly SectionPerson[]): PublishedPerson[] {
  return mergePublished(
    people
      .filter((person) => person.consent || person.login !== null)
      .map(({ memberId, consent, login }) => ({
        memberId,
        name: consent,
        login,
      })),
  );
}

export function mergePublished(
  ...lists: readonly (readonly PublishedPerson[])[]
): PublishedPerson[] {
  const merged = new Map<string, PublishedPerson>();
  for (const person of lists.flat()) {
    const known = merged.get(person.memberId);
    merged.set(person.memberId, {
      memberId: person.memberId,
      name: person.name || known?.name === true,
      login: known?.login ?? person.login,
    });
  }
  return [...merged.values()];
}

export function peopleLines(people: readonly SectionPerson[]): string[] {
  return people
    .toSorted(
      (first, second) =>
        // Login-only entries go last, so their order doesn't hint at names.
        Number(second.consent) - Number(first.consent) ||
        (first.consent
          ? first.fullName.localeCompare(second.fullName, "pl")
          : (first.login ?? "").localeCompare(second.login ?? "")),
    )
    .flatMap((person) => personLine(person) ?? []);
}

function body(parts: readonly string[]): string {
  return [GENERATED_NOTE, "", ...parts].join("\n");
}

export function renderTeamSection({ completed, teams }: TeamSection): string {
  const blocks = teams.flatMap(({ name, members }) => {
    const lines = peopleLines(members);
    return lines.length === 0
      ? []
      : [[`**${escapeText(name)}**`, "", ...lines].join("\n")];
  });
  return body([
    ...(completed ? ["_Projekt zakończony._", ""] : []),
    blocks.length === 0 ? EMPTY : blocks.join("\n\n"),
  ]);
}

export function renderBoardSection(
  term: string | null,
  people: readonly SectionPerson[],
): string {
  const lines = peopleLines(people);
  return body([
    ...(term === null ? [] : [`**${escapeText(term)}**`, ""]),
    ...(lines.length === 0 ? [EMPTY] : lines),
  ]);
}

export function renderProjectsSection(
  projects: readonly PublicProject[],
): string {
  return body(
    projects.length === 0
      ? ["_Na razie nie ma publicznych projektów._"]
      : projects.map(
          ({ name, url, completed }) =>
            `- ${link(escapeText(name), url)}${completed ? " (zakończony)" : ""}`,
        ),
  );
}

export function renderMembersSection(people: readonly SectionPerson[]): string {
  const lines = peopleLines(people);
  return body(lines.length === 0 ? [EMPTY] : lines);
}
