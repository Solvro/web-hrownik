import { configureZodPolish } from "@/lib/zod-polish";

/** Runs once per server instance, before any request (incl. server actions). */
export function register() {
  configureZodPolish();
}
