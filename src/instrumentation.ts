import { configureZodPolish } from "@/lib/zod-polish";

/** Runs once per server instance, before any request (incl. server actions). */
export function register() {
  configureZodPolish();
  // Form and API days are stored as midnight in the server's timezone.
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (timeZone !== "Europe/Warsaw") {
    console.warn(
      `[hrownik] The server runs in ${timeZone}; set TZ=Europe/Warsaw so dates are stored as Polish days.`,
    );
  }
}
