/**
 * Bookmarks, the app's half (ADR-0031; web-core `modules/bookmarks` holds the rules, contracts
 * `modules/bookmarks` the stored data). The only file other code may import; `modules/registry.ts`
 * does. See web-core's `modules/bookmarks/index.ts` for how to remove the module.
 */
import type { WebModule } from "../web-module.ts";
import { BookmarksRuntime } from "./bookmarks-runtime.ts";
import { BOOKMARKS_STRINGS } from "./bookmarks-strings.ts";

export const BOOKMARKS_WEB_MODULE: WebModule = {
  id: "bookmarks",
  strings: BOOKMARKS_STRINGS,
  create: (host) => new BookmarksRuntime(host),
};
