import { z } from "zod";
import { VfsPathSchema } from "../common.ts";
import { ScreenElementIdSchema, ScreenElementSchema, ScreenRowSchema } from "./screen-elements.ts";
import { SCREEN_LIMITS } from "./screen-limits.ts";

/**
 * What a plugin asks of fdash for its screen. The answer comes back as the message `answer` with the same `id`. Data
 * of the plugin and its settings are not here: its server code has `kv` and `settings` already.
 */
export const ScreenCallSchema = z.discriminatedUnion("name", [
  /** Starts a task of the plugin as a job, as a page does (ADR-0045); the answer is `{ jobId }`. */
  z.object({
    name: z.literal("startTask"),
    id: z.int().nonnegative(),
    taskId: z.string().min(1).max(130),
    input: z.unknown(),
    title: z.string().min(1).max(200).optional(),
  }),
  z.object({ name: z.literal("cancelTask"), id: z.int().nonnegative(), jobId: z.string().min(1).max(200) }),
  /**
   * Asks for the messages `job` of a job that another opening of the screen started; the answer is how it is now, or the
   * error `NOT_FOUND` for one that fdash does not know any more.
   */
  z.object({ name: z.literal("followTask"), id: z.int().nonnegative(), jobId: z.string().min(1).max(200) }),
  /** What the screen gets as `state` when it is opened again; `null` forgets it. */
  z.object({ name: z.literal("saveState"), id: z.int().nonnegative(), state: z.unknown() }),
  /** Opens the settings of the plugin, at the setting `property` when there is one. */
  z.object({
    name: z.literal("openSettings"),
    id: z.int().nonnegative(),
    property: z.string().min(1).max(200).optional(),
  }),
  /**
   * Puts the cursor on a file in the other panel (on a phone in another tab), or opens it in its viewer. Only what the plugin may read.
   */
  z.object({
    name: z.literal("showFile"),
    id: z.int().nonnegative(),
    path: VfsPathSchema,
    open: z.literal(true).optional(),
  }),
  /** The user chooses files and folders in fdash; the answer is `{ files }` (`ScreenFile`), empty when they chose nothing. */
  z.object({
    name: z.literal("chooseFiles"),
    id: z.int().nonnegative(),
    title: z.string().min(1).max(200).optional(),
  }),
  /** Closes the tab of the screen. */
  z.object({ name: z.literal("close"), id: z.int().nonnegative() }),
]);

/**
 * What changed (plugin to user interface). The first one describes the whole screen, and so does one that answers the
 * message `repeat`; `whole` says so, and what was known before is dropped.
 *
 * Applied in this order: `elements` replace or add those with the same id, `removed` go, `rows` are put at their places.
 */
export const ScreenUpdateSchema = z.object({
  /** 1, 2, 3, ... When one is missing the user interface sends `repeat`. */
  version: z.int().positive(),
  /** The number of the last message that this update knows of (`ScreenMessage.n`); 0 for none. */
  answers: z.int().nonnegative(),
  whole: z.literal(true).optional(),
  elements: z.array(ScreenElementSchema).max(SCREEN_LIMITS.elements).optional(),
  removed: z.array(ScreenElementIdSchema).max(SCREEN_LIMITS.elements).optional(),
  /** Rows of tables from the place `from` on. */
  rows: z
    .array(
      z.object({
        table: ScreenElementIdSchema,
        from: z.int().nonnegative(),
        rows: z.array(ScreenRowSchema).max(SCREEN_LIMITS.rowsAtOnce),
      }),
    )
    .max(SCREEN_LIMITS.rowsAtOnce)
    .optional(),
  calls: z.array(ScreenCallSchema).max(100).optional(),
});

export type ScreenCall = z.infer<typeof ScreenCallSchema>;
export type ScreenUpdate = z.infer<typeof ScreenUpdateSchema>;
export type ScreenRows = NonNullable<ScreenUpdate["rows"]>[number];
