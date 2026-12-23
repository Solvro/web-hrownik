const STUDENT_DOMAIN = "@student.pwr.edu.pl";
const STUDENT_INDEX = /^\d{4,8}$/u;

export function normalizeGoogleEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isStudentEmail(email: string): boolean {
  return normalizeGoogleEmail(email).endsWith(STUDENT_DOMAIN);
}

/** The member's student address, preferring the one they sign in with. */
export function pickStudentEmail(
  emails: readonly { email: string; kind: "login" | "notification" }[],
): string | null {
  const first = emails
    .filter(({ email }) => isStudentEmail(email))
    .map(({ email, kind }) => ({
      email: normalizeGoogleEmail(email),
      rank: kind === "login" ? 0 : 1,
    }))
    .toSorted((a, b) => a.rank - b.rank || a.email.localeCompare(b.email))
    .at(0);
  return first?.email ?? null;
}

export function studentEmailFromIndex(index: string | null): string | null {
  const trimmed = index?.trim() ?? "";
  return STUDENT_INDEX.test(trimmed) ? `${trimmed}${STUDENT_DOMAIN}` : null;
}
