import { z } from "zod";
import { IdSchema, VfsPathSchema } from "./common.ts";
import { JobProgressSchema, JobQuestionSchema, JobSchema } from "./jobs.ts";
import { RestartStateSchema } from "./system.ts";

/**
 * `WS /api/v1/events` (C4, ADR-0015).
 *
 * Handshake: the client's first message is `hello` with its API version and, after a reconnect,
 * the `seq` of the last event it processed. The server answers `welcome` (API and build version,
 * current `seq`) and then either replays the missed events from a short buffer or sends `resync`,
 * after which the client reloads its state over HTTP. v1 may always answer with `resync`.
 *
 * Every server message is an envelope `{ seq, type, version, payload }`: `seq` grows by one per
 * event on this server instance, `version` is the payload schema's version, so a payload can evolve
 * without breaking older clients.
 */

export const WsHelloSchema = z.strictObject({
  type: z.literal("hello"),
  apiVersion: z.string().min(1),
  /** Last event the client processed; absent on the first connection. */
  lastSeq: z.int().nonnegative().optional(),
});

export const WsClientMessageSchema = z.discriminatedUnion("type", [
  WsHelloSchema,
  z.object({ type: z.literal("watch"), paths: z.array(VfsPathSchema).max(200) }),
  z.object({ type: z.literal("unwatch"), paths: z.array(VfsPathSchema).max(200) }),
  /**
   * The paths this client's tabs show, sent whenever the set of mounts among them changes. Keeps
   * those mounts open; a disconnect releases them (after the idle grace period).
   */
  z.object({ type: z.literal("mounts.inUse"), paths: z.array(VfsPathSchema).max(200) }),
]);

const envelope = <T extends string, P extends z.ZodType>(type: T, payload: P) =>
  z.strictObject({
    seq: z.int().nonnegative(),
    type: z.literal(type),
    version: z.literal(1),
    payload,
  });

export const WsServerMessageSchema = z.discriminatedUnion("type", [
  /** First message after `hello`; `seq` is the server's current event number. */
  envelope(
    "welcome",
    z.strictObject({ apiVersion: z.string().min(1), build: z.string().min(1), resumed: z.boolean() }),
  ),
  /** Events since `lastSeq` are not available: reload state over HTTP, then continue from `seq`. */
  envelope("resync", z.strictObject({})),
  envelope("job.updated", z.strictObject({ job: JobSchema })),
  envelope("job.progress", z.strictObject({ id: IdSchema, progress: JobProgressSchema })),
  envelope("job.question", z.strictObject({ id: IdSchema, question: JobQuestionSchema })),
  envelope("fs.changed", z.strictObject({ path: VfsPathSchema })),
  envelope("plugins.changed", z.strictObject({})),
  envelope("settings.changed", z.strictObject({ revision: z.int().nonnegative() })),
  /** Restart scheduled, cancelled or starting; on `restarting` the client shows its overlay. */
  envelope("system.restart", z.strictObject({ state: RestartStateSchema })),
  /** Mounted roots closed while possibly in use; tabs move to the outermost source's folder. */
  envelope(
    "mounts.closed",
    z.strictObject({
      /** Root directories of the closed mounts. */
      roots: z.array(VfsPathSchema).min(1),
      reason: z.enum(["pluginUnavailable", "sourceChanged", "providerFailed"]),
    }),
  ),
]);

export type WsClientMessage = z.infer<typeof WsClientMessageSchema>;
export type WsServerMessage = z.infer<typeof WsServerMessageSchema>;
