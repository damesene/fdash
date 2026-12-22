import { coreHandlers } from "../handlers/core-handlers.ts";
import { fileHandlers } from "../handlers/file-handlers.ts";
import { jobHandlers } from "../handlers/job-handlers.ts";
import { planHandlers } from "../handlers/plan-handlers.ts";
import { pluginHandlers } from "../handlers/plugin-handlers.ts";
import { pluginSettingsHandlers } from "../handlers/plugin-settings-handlers.ts";
import { renditionHandlers } from "../handlers/rendition-handlers.ts";
import { settingsHandlers } from "../handlers/settings-handlers.ts";
import { systemHandlers } from "../handlers/system-handlers.ts";
import { transferHandlers } from "../handlers/transfer-handlers.ts";
import { userDataHandlers } from "../handlers/user-data-handlers.ts";
import type { JsonHandlers } from "./api-types.ts";
import type { HandlerContext } from "./handler-context.ts";

/**
 * The handler of every JSON route, keyed by route name. The type requires one per route of the
 * contracts that is not a stream route, so a new route without a handler does not compile.
 */
export function createJsonHandlers(context: HandlerContext): JsonHandlers {
  return {
    ...coreHandlers(context),
    ...fileHandlers(context),
    ...settingsHandlers(context),
    ...userDataHandlers(context),
    ...planHandlers(context),
    ...jobHandlers(context),
    ...transferHandlers(context),
    ...pluginHandlers(context),
    ...pluginSettingsHandlers(context),
    ...renditionHandlers(context),
    ...systemHandlers(context),
  };
}
