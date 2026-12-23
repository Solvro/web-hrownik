import * as z from "zod";

const platformDecisionSchema = z.discriminatedUnion("apply", [
  z.strictObject({
    apply: z.literal(true),
    fingerprint: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .meta({ description: "Wartość `fingerprint` tej platformy z podglądu." }),
  }),
  // A fingerprint echoed from the preview is harmless here and ignored.
  z.strictObject({
    apply: z.literal(false),
    fingerprint: z.string().trim().max(200).optional(),
  }),
]);

/** The caller's decision about platform changes shown in the preview. */
export const confirmationSchema = z.strictObject({
  platforms: z.strictObject({
    discord: platformDecisionSchema.optional(),
    github: platformDecisionSchema.optional(),
    google_drive: platformDecisionSchema.optional(),
  }),
});

export type Confirmation = z.infer<typeof confirmationSchema>;
