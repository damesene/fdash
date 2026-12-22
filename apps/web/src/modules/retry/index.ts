/**
 * Retry, the app's half (owner decisions 2026-12-21; web-core `modules/retry` holds the rule, the
 * command and its job action). The only file other code may import; `modules/registry.ts` does.
 * See web-core's `modules/retry/index.ts` for how to remove the module.
 */
import type { WebModule } from "../web-module.ts";
import { RetryRuntime } from "./retry-runtime.ts";
import { RETRY_STRINGS } from "./retry-strings.ts";

export const RETRY_WEB_MODULE: WebModule = {
  id: "retry",
  strings: RETRY_STRINGS,
  create: (host) => new RetryRuntime(host),
};
