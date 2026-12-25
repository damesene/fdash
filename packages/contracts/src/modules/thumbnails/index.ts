/**
 * Thumbnails (ADR-0031, ADR-0034): the settings of the module. Removing the module: see web-core's
 * `modules/thumbnails/index.ts`.
 */
import { z } from "zod";
import { defineModuleSettings } from "../../user-data/define-module-settings.ts";

export const THUMBNAILS_SETTINGS = defineModuleSettings({
  /** Whether lists show thumbnails. */
  shown: { schema: z.boolean(), default: true },
});
