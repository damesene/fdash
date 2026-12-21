/**
 * Type to filter, the app's half (owner decision 2026-12-21; web-core `modules/filter` holds the
 * rules). The only file other code may import; `modules/registry.ts` does. See web-core's
 * `modules/filter/index.ts` for how to remove the module.
 */
import type { WebModule } from "../web-module.ts";
import { FilterRuntime } from "./filter-runtime.ts";
import { FILTER_STRINGS } from "./filter-strings.ts";

export const FILTER_WEB_MODULE: WebModule = {
  id: "filter",
  strings: FILTER_STRINGS,
  create: (host) => new FilterRuntime(host),
};
