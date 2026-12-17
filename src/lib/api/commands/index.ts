import type { WriteCommand } from "./define";
import { memberCommands } from "./members";
import { projectCommands } from "./projects";
import { roleCommands } from "./roles";
import { createSectionCommand, updateSectionCommand } from "./sections";
import { teamCommands } from "./teams";

/** Every write operation of the API. MCP offers each of them as a tool. */
export const WRITE_COMMANDS: readonly WriteCommand[] = [
  ...memberCommands,
  ...roleCommands,
  createSectionCommand,
  updateSectionCommand,
  ...projectCommands,
  ...teamCommands,
];
