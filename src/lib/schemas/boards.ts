import * as z from "zod";

import {
  isFormDateRangeOrdered,
  optionalFormDateSchema,
} from "@/lib/schemas/dates";

export const boardTermFormSchema = z
  .object({
    name: z.string().trim().min(1, "Podaj nazwę kadencji").max(120),
    startsAt: optionalFormDateSchema,
    endsAt: optionalFormDateSchema,
    description: z.string().trim().max(1000).optional().or(z.literal("")),
  })
  .refine((value) => isFormDateRangeOrdered(value.startsAt, value.endsAt), {
    error: "Data końca nie może być wcześniejsza niż data początku.",
    path: ["endsAt"],
  });

export type BoardTermFormValues = z.infer<typeof boardTermFormSchema>;
