import { configureZodPolish } from "@/lib/zod-polish";

// Runs in the browser before the app becomes interactive, so client-side
// form validation (zodResolver) uses the same Polish messages as the server.
configureZodPolish();
