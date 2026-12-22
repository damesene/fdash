// Generated from packages/contracts/wit by tooling/wit-codegen (ADR-0023). Do not edit:
// change the WIT and run `pnpm gen:plugin-runtime`.

import type { z } from "zod";

/** The WIT package of the plugin runtime interface. */
export const PLUGIN_RUNTIME_PACKAGE = "fdash:plugin";

/** Its version: the API version of the plugin SDK, sent in the handshake (ADR-0020). */
export const PLUGIN_RUNTIME_VERSION = "0.5.0";

/** One method of the JSON-RPC transport. */
export interface RuntimeMethod {
  /** The member of `PluginHostImports` or `PluginGuestExports` that implements it. */
  readonly interface: string;
  readonly func: string;
  /** Parameter names in WIT order, for positional calls. */
  readonly params: readonly string[];
  readonly paramsSchema: z.ZodType;
  /** `null` for a notification (no response). */
  readonly resultSchema: z.ZodType | null;
}
