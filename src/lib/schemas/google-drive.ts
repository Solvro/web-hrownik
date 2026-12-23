import * as z from "zod";

import { parseDriveId } from "@/lib/google-drive/drive-link";

export const driveFormSchema = z.object({
  link: z
    .string()
    .trim()
    .min(1, "Wklej link do dysku")
    .refine(
      (value) => value === "" || parseDriveId(value) !== null,
      "To nie wygląda na link do dysku współdzielonego",
    ),
});

export type DriveFormValues = z.infer<typeof driveFormSchema>;

export const googleAddressFormSchema = z.object({
  email: z.string().trim().pipe(z.email()),
});

export type GoogleAddressFormValues = z.infer<typeof googleAddressFormSchema>;
