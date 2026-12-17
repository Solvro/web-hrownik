import type { WriteCommand } from "./define";
import { createSectionCommand, updateSectionCommand } from "./sections";

/** Every write operation of the API. MCP offers each of them as a tool. */
export const WRITE_COMMANDS: readonly WriteCommand[] = [
  createSectionCommand,
  updateSectionCommand,
];
