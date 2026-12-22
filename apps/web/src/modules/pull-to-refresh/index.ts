/**
 * Pull to refresh, the app's half (brief 11.7 item 10; web-core `modules/pull-to-refresh` holds
 * the spinner's maths): the spinner over the shown list follows the shell's list gestures, and a
 * pull released past the threshold runs the core's `view.refresh`. The only file other code may
 * import; `modules/registry.ts` does. See web-core's `modules/pull-to-refresh/index.ts` for how to
 * remove the module.
 */
import { createElement } from "react";
import type { WebModule } from "../web-module.ts";
import { PullFeed } from "./pull-feed.ts";
import { PullOverlay } from "./pull-overlay.tsx";
import { PULL_TO_REFRESH_STRINGS } from "./pull-to-refresh-strings.ts";

export const PULL_TO_REFRESH_WEB_MODULE: WebModule = {
  id: "pull-to-refresh",
  strings: PULL_TO_REFRESH_STRINGS,
  create: (host) => {
    const feed = new PullFeed();
    const refresh = () => host.run("view.refresh");
    return {
      subscribe: () => () => undefined,
      listGesture: { move: (state) => feed.move(state), end: (kind) => feed.end(kind) },
      listOverlay: ({ fetching }) => createElement(PullOverlay, { feed, fetching, refresh, t: host.t }),
    };
  },
};
