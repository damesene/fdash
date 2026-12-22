/**
 * "Clear finished", the app's half (owner decision 2026-12-21; web-core `modules/clear-finished`
 * holds the command). The only file other code may import; `modules/registry.ts` does. See
 * web-core's `modules/clear-finished/index.ts` for how to remove the module.
 */
import type { WebModule } from "../web-module.ts";
import { ClearFinishedRuntime } from "./clear-finished-runtime.ts";
import { CLEAR_FINISHED_STRINGS } from "./clear-finished-strings.ts";

export const CLEAR_FINISHED_WEB_MODULE: WebModule = {
  id: "clear-finished",
  strings: CLEAR_FINISHED_STRINGS,
  create: (host) => new ClearFinishedRuntime(host),
};
