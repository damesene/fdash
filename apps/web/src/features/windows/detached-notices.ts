import type { DetachedNotice } from "@fdash-app/web-core";

/** What a window with one tab says to its user, by the string's key. */
export const DETACHED_NOTICES: Readonly<Record<DetachedNotice, string>> = {
  full: "viewers.attachFull",
  alone: "viewers.attachAlone",
  empty: "viewers.windowEmpty",
};
