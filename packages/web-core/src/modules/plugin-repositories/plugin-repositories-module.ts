import type { CoreModule } from "../core-module.ts";

/**
 * Plugin repositories as a module (ADR-0047, ADR-0031): no commands, keys or entries of its own. The app's half
 * adds the tab "Available" to the plugins page and the updates to the installed plugins there.
 */
export const PLUGIN_REPOSITORIES_MODULE: CoreModule = { id: "plugin-repositories" };
