import type { Core } from "../core/create-core.ts";

/** What the route handlers share: the wired core and the facts of this deployment. */
export interface HandlerContext {
  readonly core: Core;
  /** Build version of the deployed application (`GET /health`). */
  readonly version: string;
  /** OS locations of the configured roots, redacted from error bodies (`toApiError`). */
  readonly osPaths: readonly string[];
}
