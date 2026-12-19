import { z } from "zod";
import { IdSchema, RootIdSchema, VfsPathStringSchema } from "./common.ts";
import { JobProgressSchema, JobQuestionSchema, JobSchema } from "./jobs.ts";
import { RestartStateSchema } from "./system.ts";

/** Messages on `WS /api/v1/events`. Flat objects discriminated by `type`. */

export const WsClientMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("watch"), paths: z.array(VfsPathStringSchema).max(200) }),
  z.object({ type: z.literal("unwatch"), paths: z.array(VfsPathStringSchema).max(200) }),
  /**
   * The full set of mounted roots this client's tabs show, sent whenever it changes. Keeps them
   * open; a disconnect releases them (after the idle grace period).
   */
  z.object({ type: z.literal("mounts.inUse"), rootIds: z.array(RootIdSchema).max(200) }),
]);

export const WsServerMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("job.updated"), job: JobSchema }),
  z.object({ type: z.literal("job.progress"), id: IdSchema, progress: JobProgressSchema }),
  z.object({ type: z.literal("job.question"), id: IdSchema, question: JobQuestionSchema }),
  z.object({ type: z.literal("fs.changed"), path: VfsPathStringSchema }),
  z.object({ type: z.literal("plugins.changed") }),
  z.object({ type: z.literal("settings.changed") }),
  /** Restart scheduled, cancelled or starting; on `restarting` the client shows its overlay. */
  z.object({ type: z.literal("system.restart"), state: RestartStateSchema }),
  /** Mounted roots closed while possibly in use; tabs move to the outermost source's folder. */
  z.object({
    type: z.literal("mounts.closed"),
    rootIds: z.array(RootIdSchema).min(1),
    reason: z.enum(["pluginUnavailable", "sourceChanged", "providerFailed"]),
  }),
]);

export type WsClientMessage = z.infer<typeof WsClientMessageSchema>;
export type WsServerMessage = z.infer<typeof WsServerMessageSchema>;
