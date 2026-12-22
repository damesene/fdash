/**
 * The share target, the app's half (brief 11.9; web-core `modules/share-target` adds the manifest's
 * `share_target` and holds the share's flow): when another app opened fdash to share files, the
 * folder picker asks where they go and the core's upload path uploads them. The only file other
 * code may import; `modules/registry.ts` does. See web-core's `modules/share-target/index.ts` for
 * how to remove the module.
 */
import type { WebModule } from "../web-module.ts";
import { ShareTargetRuntime } from "./share-target-runtime.ts";
import { SHARE_TARGET_STRINGS } from "./share-target-strings.ts";

export const SHARE_TARGET_WEB_MODULE: WebModule = {
  id: "share-target",
  strings: SHARE_TARGET_STRINGS,
  create: (host) => {
    const runtime = new ShareTargetRuntime(host);
    return {
      subscribe: () => () => undefined,
      start: () => void runtime.start(),
    };
  },
};
