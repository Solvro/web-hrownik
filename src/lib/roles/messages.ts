import { refusalMessage } from "@/lib/operation-error";

export const ROLE_HIERARCHY_DENIED =
  "Możesz nadawać, odbierać i zmieniać tylko role oraz grupy z mniejszą liczbą uprawnień niż Twoja najwyższa aktywna rola.";

export const BOARD_TERM_SWITCH_DENIED =
  "Aktywną kadencję zarządu może zmienić tylko osoba z najwyższym poziomem uprawnień.";

export const UPCOMING_TERM_DENIED =
  "Przypisania w nadchodzącej kadencji może zmieniać tylko osoba z najwyższym poziomem uprawnień.";

export function isRoleAuthorityError(error: unknown): boolean {
  const message =
    refusalMessage(error) ?? (error instanceof Error ? error.message : error);
  return (
    message === ROLE_HIERARCHY_DENIED ||
    message === BOARD_TERM_SWITCH_DENIED ||
    message === UPCOMING_TERM_DENIED ||
    message === "ROLE_HIERARCHY_DENIED" ||
    message === "BOARD_TERM_SWITCH_DENIED"
  );
}
