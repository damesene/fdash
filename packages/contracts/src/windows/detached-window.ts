import { z } from "zod";
import { CarriedJobSchema, TabLuggageSchema } from "./tab-luggage.ts";

/**
 * The messages between the app's window and a window with one tab detached from it (ADR-0038). Every
 * window of the same fdash hears all of them, so each names the detached window it is about. A side
 * ignores a message it does not know, so more can be added.
 */

/** Need not be hard to guess: only pages of fdash itself hear the messages. */
const WindowIdSchema = z.string().min(1).max(64);

/**
 * Until when a tab may be taken, in milliseconds since the epoch (all windows are on one computer). The window that offers it goes
 * on with it a moment later, and nothing could call back a message that waits for a window that is busy.
 */
const UntilSchema = z.int().nonnegative();

/** A tab as it travels between windows: the stored form of its kind, which its codec reads, with what the kind adds for a window. */
export const DetachedTabSchema = z.object({
  kind: z.string().min(1).max(64),
  dataVersion: z.int().nonnegative(),
  data: z.unknown(),
});
export type DetachedTab = z.infer<typeof DetachedTabSchema>;

/** From the detached window. */
export const DetachedToAppSchema = z.discriminatedUnion("type", [
  /** It is loaded and waits for its tab; again after a reload. */
  z.object({ type: z.literal("ready"), windowId: WindowIdSchema }),
  /** The tab is on screen: it leaves the app's window now. */
  z.object({ type: z.literal("shown"), windowId: WindowIdSchema }),
  /** The tab as it is now (another file, another place in it). */
  z.object({ type: z.literal("changed"), windowId: WindowIdSchema, tab: DetachedTabSchema }),
  /** The jobs that belong to the window: all of them, whenever that changes. The app's window asks nothing about them. */
  z.object({ type: z.literal("jobs"), windowId: WindowIdSchema, jobs: z.array(CarriedJobSchema) }),
  /** The user wants the tab back in the app's window, which passes over it after `until`. */
  z.object({
    type: z.literal("attach"),
    windowId: WindowIdSchema,
    tab: DetachedTabSchema,
    luggage: TabLuggageSchema,
    until: UntilSchema,
  }),
]);
export type DetachedToApp = z.infer<typeof DetachedToAppSchema>;

/** To the detached window. */
export const AppToDetachedSchema = z.discriminatedUnion("type", [
  /** The answer to `ready` while the plugin of the tab still has something to answer: `tab` follows, or the window closes. */
  z.object({ type: z.literal("soon"), windowId: WindowIdSchema }),
  /** The answer to `ready`; the window passes over it after `until`, as the tab stays in the app's window then. */
  z.object({
    type: z.literal("tab"),
    windowId: WindowIdSchema,
    tab: DetachedTabSchema,
    luggage: TabLuggageSchema,
    until: UntilSchema,
  }),
  /** The tab cannot come back: its panel is full. The window stays. */
  z.object({ type: z.literal("full"), windowId: WindowIdSchema }),
  /**
   * An app's window that starts has taken the tab back, as the one before it left it behind (it crashed).
   * Another window of the app may still own this one, so it asks (`ready`) and closes only when nobody
   * answers.
   */
  z.object({ type: z.literal("close"), windowId: WindowIdSchema }),
]);
export type AppToDetached = z.infer<typeof AppToDetachedSchema>;
