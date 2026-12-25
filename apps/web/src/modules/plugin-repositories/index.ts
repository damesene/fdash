/**
 * Plugin repositories, the app's half (ADR-0047, ADR-0031; web-core `modules/plugin-repositories` holds the rules).
 * The only file other code may import; `modules/registry.ts` does. See web-core's
 * `modules/plugin-repositories/index.ts` for how to remove the module.
 */
import type { WebModule } from "../web-module.ts";
import { PluginRepositoriesRuntime } from "./plugin-repositories-runtime.ts";
import { PLUGIN_REPOSITORIES_STRINGS } from "./plugin-repositories-strings.ts";

export const PLUGIN_REPOSITORIES_WEB_MODULE: WebModule = {
  id: "plugin-repositories",
  strings: PLUGIN_REPOSITORIES_STRINGS,
  create: (host) => new PluginRepositoriesRuntime(host),
};
