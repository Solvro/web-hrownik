import * as z from "zod";

export const apiKeyAccessOptions = ["read", "write"] as const;
export type ApiKeyAccess = (typeof apiKeyAccessOptions)[number];

export const apiKeyFormSchema = z.object({
  name: z.string().trim().min(1, "Podaj nazwę").max(80),
  access: z.enum(apiKeyAccessOptions),
});

export type ApiKeyFormValues = z.infer<typeof apiKeyFormSchema>;
