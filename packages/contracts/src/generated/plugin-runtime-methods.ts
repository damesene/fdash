// Generated from packages/contracts/wit by tooling/wit-codegen (ADR-0023). Do not edit:
// change the WIT and run `pnpm gen:plugin-runtime`.

import type { z } from "zod";

/** The WIT package of the plugin API. */
export const PLUGIN_API_PACKAGE = "fdash:plugin";

/** Its version: the version of the plugin API, sent in the handshake (ADR-0020). */
export const PLUGIN_API_VERSION = "0.6.0";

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
