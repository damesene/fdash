import { z } from "zod";
import { IdSchema, VfsPathStringSchema } from "./common.ts";
import { JobProgressSchema, JobQuestionSchema, JobSchema } from "./jobs.ts";
import { RestartStateSchema } from "./system.ts";

/** Messages on `WS /api/v1/events`. Flat objects discriminated by `type`. */

export const WsClientMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("watch"), paths: z.array(VfsPathStringSchema).max(200) }),
  z.object({ type: z.literal("unwatch"), paths: z.array(VfsPathStringSchema).max(200) }),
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
]);

export type WsClientMessage = z.infer<typeof WsClientMessageSchema>;
export type WsServerMessage = z.infer<typeof WsServerMessageSchema>;
