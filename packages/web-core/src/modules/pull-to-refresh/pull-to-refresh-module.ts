import type { CoreModule } from "../core-module.ts";

/**
 * Pull to refresh: the module adds no command or key; its app half draws the spinner over the
 * shown list and runs the core's `view.refresh` when a pull is released past the threshold.
 */
export const PULL_TO_REFRESH_MODULE: CoreModule = { id: "pull-to-refresh" };
