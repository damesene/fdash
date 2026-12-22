/**
 * Saved tab sets (ADR-0031, ADR-0032): the per-user data of the tab sets module, a collection of
 * sets by id, each with its own revision (taken from a counter of the file, so it never repeats
 * for an id, also after a delete). Removing the module: see web-core's `modules/tab-sets/index.ts`.
 */
import { z } from "zod";
import { VfsPathSchema } from "../../common.ts";
import { MAX_TABS_PER_PANEL } from "../../settings.ts";
import { defineUserData } from "../../user-data/define-user-data.ts";

/** Most tab sets a user keeps; the server refuses to create one more (`VALIDATION_ERROR`). */
export const MAX_TAB_SETS = 200;

const TabSetPanelSchema = z.array(VfsPathSchema).max(MAX_TABS_PER_PANEL);

/** A saved tab set: its name and the folders of both panels' tabs, in tab order. */
export const TabSetSchema = z.strictObject({
  name: z.string().min(1).max(200),
  panels: z.tuple([TabSetPanelSchema, TabSetPanelSchema]),
});

export type TabSetDto = z.infer<typeof TabSetSchema>;

export const TAB_SETS_DATA = defineUserData({
  key: "tab-sets",
  shape: "collection",
  schema: TabSetSchema,
  // Version 2 was the tab set repository's own file (`tab-sets.json`); it is moved aside.
  schemaVersion: 3,
  limits: { maxItems: MAX_TAB_SETS },
});
