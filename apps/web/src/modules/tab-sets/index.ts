/**
 * Saved tab sets, the app's half (ADR-0031; web-core `modules/tab-sets` holds the rules, contracts
 * `modules/tab-sets` the stored data). The only file other code may import; `modules/registry.ts`
 * does. See web-core's `modules/tab-sets/index.ts` for how to remove the module.
 */
import type { WebModule } from "../web-module.ts";
import { TabSetsRuntime } from "./tab-sets-runtime.ts";
import { TAB_SETS_STRINGS } from "./tab-sets-strings.ts";

export const TAB_SETS_WEB_MODULE: WebModule = {
  id: "tab-sets",
  strings: TAB_SETS_STRINGS,
  create: (host) => new TabSetsRuntime(host),
};
