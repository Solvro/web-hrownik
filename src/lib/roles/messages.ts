import { refusalMessage } from "@/lib/operation-error";

export const ROLE_HIERARCHY_DENIED =
  "Możesz nadawać, odbierać i zmieniać tylko role oraz grupy z mniejszą liczbą uprawnień niż Twoja najwyższa aktywna rola.";

export const BOARD_TERM_SWITCH_DENIED =
  "Aktywną kadencję zarządu może zmienić tylko osoba z najwyższym poziomem uprawnień.";

// A term without dates that is neither active nor over counts as upcoming,
// so the message says how to fix an old term entered without dates.
export const UPCOMING_TERM_DENIED =
  "Przypisania w nadchodzącej kadencji może zmieniać tylko osoba z najwyższym poziomem uprawnień. Jeśli to dawna kadencja bez dat, poproś tę osobę o uzupełnienie jej dat.";

export const HIGHER_MEMBER_DENIED =
  "Ta osoba ma wyższe uprawnienia niż Ty, więc nie możesz zmieniać jej danych. Poproś kogoś z co najmniej takimi uprawnieniami.";

export const HIGHER_BULK_MEMBERS_DENIED =
  "Nie możesz zmieniać danych osób z wyższymi uprawnieniami niż Twoje. Odznacz:";

/** Names who blocks a change of several people at once. */
export function higherBulkMembersDenied(names: readonly string[]): string {
  const shown = names.slice(0, 3).join(", ");
  const rest = names.length - 3;
  return `${HIGHER_BULK_MEMBERS_DENIED} ${shown}${rest > 0 ? ` i jeszcze ${rest}` : ""}.`;
}

export const HIGHER_SECTION_MEMBER_DENIED =
  "W tej sekcji jest osoba z wyższymi uprawnieniami niż Twoje, więc sekcję może usunąć tylko ktoś z co najmniej takimi uprawnieniami.";

export const SIGN_IN_DENIED =
  "Adresy do logowania, numer indeksu, login GitHub i nazwę na Discordzie tej osoby może zmienić tylko ktoś, kto mógłby nadać jej wszystkie role.";

export const ACCOUNT_LINK_DENIED =
  "Konto tej osoby może powiązać tylko ktoś, kto mógłby nadać jej wszystkie role.";

export function isRoleAuthorityError(error: unknown): boolean {
  const message =
    refusalMessage(error) ?? (error instanceof Error ? error.message : error);
  return (
    (typeof message === "string" &&
      message.startsWith(HIGHER_BULK_MEMBERS_DENIED)) ||
    message === ROLE_HIERARCHY_DENIED ||
    message === BOARD_TERM_SWITCH_DENIED ||
    message === UPCOMING_TERM_DENIED ||
    message === HIGHER_MEMBER_DENIED ||
    message === HIGHER_SECTION_MEMBER_DENIED ||
    message === ACCOUNT_LINK_DENIED ||
    message === SIGN_IN_DENIED ||
    message === "ROLE_HIERARCHY_DENIED" ||
    message === "BOARD_TERM_SWITCH_DENIED"
  );
}

/** Safe to import in client code. */
export const ROLE_ALREADY_HELD_MESSAGE = "Ta osoba ma już tę rolę.";

export const UPCOMING_TERM_DATES_DENIED =
  "Daty nadchodzącej kadencji może zmieniać tylko osoba z najwyższym poziomem uprawnień.";

export const STALE_ROLES_MESSAGE =
  "Role zmieniły się od otwarcia formularza. Odśwież stronę, żeby nie cofnąć tych zmian.";

export const STALE_FORM_MESSAGE =
  "Dane zmieniły się od otwarcia formularza. Odśwież stronę, żeby nie cofnąć tych zmian.";
