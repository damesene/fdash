import { z } from "zod";
import { TimestampSchema } from "./common.ts";

/** Controlled restart of the application (brief 8.4). */
export const RestartModeSchema = z.enum(["now", "afterJobs"]);

export const RestartRequestSchema = z.object({ mode: RestartModeSchema });

/**
 * Restart state as the UI needs it. `pendingChanges` is true while plugin changes wait for a
 * restart; `startId` changes with every start, so a reconnecting client knows it must reload.
 */
const RestartCommonShape = {
  pendingChanges: z.boolean(),
  /** Jobs with a worker process (running, cancelling, waiting for input). */
  runningJobs: z.int().nonnegative(),
  startId: z.string().min(1),
};

export const RestartStateSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("idle"), ...RestartCommonShape }),
  z.strictObject({
    status: z.literal("scheduled"),
    mode: z.literal("afterJobs"),
    requestedAt: TimestampSchema,
    ...RestartCommonShape,
  }),
  z.strictObject({
    status: z.literal("restarting"),
    mode: RestartModeSchema,
    requestedAt: TimestampSchema,
    ...RestartCommonShape,
  }),
]);

export type RestartMode = z.infer<typeof RestartModeSchema>;
export type RestartRequest = z.infer<typeof RestartRequestSchema>;
export type RestartStateDto = z.infer<typeof RestartStateSchema>;
