import { z } from "zod";
import { TimestampSchema } from "./common.ts";

/** Controlled restart of the application (brief 8.4). */
export const RestartModeSchema = z.enum(["now", "afterJobs"]);

export const RestartRequestSchema = z.object({ mode: RestartModeSchema });

/**
 * Restart state as the UI needs it. `pendingChanges` is true while plugin changes wait for a
 * restart; `startId` changes with every start, so a reconnecting client knows it must reload.
 */
export const RestartStateSchema = z.object({
  status: z.enum(["idle", "scheduled", "restarting"]),
  mode: RestartModeSchema.optional(),
  requestedAt: TimestampSchema.optional(),
  pendingChanges: z.boolean(),
  runningJobs: z.int().nonnegative(),
  startId: z.string().min(1),
});

export type RestartMode = z.infer<typeof RestartModeSchema>;
export type RestartRequest = z.infer<typeof RestartRequestSchema>;
export type RestartStateDto = z.infer<typeof RestartStateSchema>;
