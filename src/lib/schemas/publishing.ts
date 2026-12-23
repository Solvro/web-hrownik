import * as z from "zod";

export const fingerprintSchema = z
  .string()
  .trim()
  .regex(/^[\da-f]{64}$/);

export const orgProfileKeySchema = z.enum(["public", "private"]);

export const readmeAutoUpdateSchema = z.boolean();
