import * as z from "zod";

export const emailLoginSchema = z.object({
  email: z.string().trim().min(1, "Podaj adres e-mail.").pipe(z.email()),
  // eslint-disable-next-line zod/prefer-string-schema-with-trim -- Whitespace can be part of a password.
  password: z.string().min(1, "Podaj hasło."),
});

export type EmailLoginValues = z.infer<typeof emailLoginSchema>;
