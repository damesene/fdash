import { z } from "zod";

/**
 * What goes with a tab to another window besides its data (ADR-0038, amendment of 2026-12-26): the running session of a
 * described screen and the jobs that its plugin started. Both windows run the same version of fdash.
 */

const Id = z.string().min(1);
const Count = z.int().nonnegative();

/** A text that the plugin did not take: it stands in its field with the reason. `isWaiting`: the plugin ended before it answered. */
export const CarriedTextSchema = z.object({
  /** The field, or the table of the cell. */
  id: Id,
  type: z.string(),
  label: z.string(),
  value: z.union([z.string(), z.boolean()]),
  cell: z.object({ row: z.string(), column: z.string() }).optional(),
  isWaiting: z.boolean().optional(),
});
export type CarriedText = z.infer<typeof CarriedTextSchema>;

/** Where a list was scrolled to. */
const CarriedPlaceSchema = z.object({
  content: z.string(),
  row: z.number(),
  topId: z.string().optional(),
  cursorIndex: z.int(),
  cursorId: z.string().optional(),
});

export const CarriedTableSchema = z.object({
  id: Id,
  /** The place of the cursor; -1 without rows. */
  at: z.int().min(-1),
  row: z.string().optional(),
  isTall: z.boolean(),
  /** The rows that the plugin was asked for, by the message with the number `n`. */
  asked: z.object({ from: Count, count: Count, n: Count }).optional(),
});
export type CarriedTable = z.infer<typeof CarriedTableSchema>;

const CarriedProblemSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("required") }),
  z.object({ kind: z.literal("number") }),
  z.object({ kind: z.enum(["min", "max", "long"]), limit: z.number() }),
]);

/** What fdash told above the screen, and the user has not dismissed. */
const CarriedNoticeSchema = z.discriminatedUnion("kind", [
  z.object({
    n: Count,
    kind: z.literal("notStored"),
    label: z.string(),
    text: z.string(),
    problem: CarriedProblemSchema.optional(),
  }),
  z.object({ n: Count, kind: z.literal("openedAgain"), reason: z.string() }),
  z.object({ n: Count, kind: z.literal("pasteCut"), taken: Count, lines: Count }),
]);

/** What the user typed and nobody stored, and what fdash told of the screen. */
export const CarriedTextsSchema = z.object({
  texts: z.array(CarriedTextSchema),
  notices: z.array(CarriedNoticeSchema),
});
export type CarriedTexts = z.infer<typeof CarriedTextsSchema>;

/** A session of a described screen whose plugin has answered everything, as only the user interface knows it. */
export const CarriedScreenSchema = z.object({
  /** The core knows it by this id, whichever window of the user speaks. */
  session: Id,
  /** The number of the last message; the other window counts on from it. */
  said: Count,
  /** The number of the last press. */
  pressed: Count,
  /** Dialogs the user closed and the plugin still describes, by the message that said so. */
  closed: z.array(z.object({ id: Id, n: Count })),
  folded: z.array(z.object({ id: Id, isFolded: z.boolean() })),
  tables: z.array(CarriedTableSchema),
  ...CarriedTextsSchema.shape,
});
export type CarriedScreen = z.infer<typeof CarriedScreenSchema>;

/** A job that the plugin of the tab started, or the job of a plan it proposed. */
export const CarriedJobSchema = z.object({
  id: Id,
  /** It has not ended yet as far as the tab was told: its plan may still open its preview by itself (ADR-0045). */
  isAwaited: z.boolean(),
});
export type CarriedJob = z.infer<typeof CarriedJobSchema>;

export const TabLuggageSchema = z.object({
  /** Absent for a tab without a running screen: what it shows is opened from the data of the tab. */
  screen: CarriedScreenSchema.optional(),
  /** Of a screen that ended and waits for the user: what it left, for the one that is opened in its place. */
  typed: CarriedTextsSchema.optional(),
  /** Scroll places in the tab, by their names in it. */
  places: z.array(z.object({ id: z.string(), place: CarriedPlaceSchema })),
  jobs: z.array(CarriedJobSchema),
});
export type TabLuggage = z.infer<typeof TabLuggageSchema>;
