import type { CoreModule } from "../core-module.ts";
import { clearFinishedCommands } from "./clear-finished-commands.ts";

/**
 * "Clear finished" as a module (owner decision 2026-12-21, ADR-0031): its command and, in the
 * app's half, its button on the jobs list's heading row. No default keys.
 */
export const CLEAR_FINISHED_MODULE: CoreModule = {
  id: "clear-finished",
  commands: clearFinishedCommands,
};
