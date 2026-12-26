import { z } from "zod";
import { ErrorBodySchema, IdSchema, VfsPathSchema } from "./common.ts";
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
  /** The server start `lastSeq` belongs to (G36): events are replayed only within one start. */
  startId: z.string().min(1).optional(),
});

export const WsClientMessageSchema = z.discriminatedUnion("type", [
  WsHelloSchema,
  /**
   * The paths this client's tabs show, sent whenever the set of mounts among them changes. Keeps
   * those mounts open; a disconnect releases them (after the idle grace period).
   */
  z.object({ type: z.literal("mounts.inUse"), paths: z.array(VfsPathSchema).max(200) }),
]);

/**
 * Payload versions that are not 1 (ADR-0015): `job.updated` 2 since API 1.2, when a job's `draft`
 * became a union on `kind` (ADR-0027); 3 since API 2.0, when a job's `label` became structured
 * data; 4 since API 2.2 (upload jobs, ADR-0029); 5 since API 4.3 (download jobs and labels,
 * ADR-0033); 6 since API 5.0, when a plan's `writeFile` operation carries `size` and `sha256`
 * instead of its content (P-13); 7 since API 5.5, when a job's `question` may be `invalidName`
 * (G45). A client built before reads a newer version as `unknownVersion` and reloads its state.
 */
export const WS_PAYLOAD_VERSIONS = { "job.updated": 7 } as const;

type Versioned = keyof typeof WS_PAYLOAD_VERSIONS;
type PayloadVersion<T extends string> = T extends Versioned ? (typeof WS_PAYLOAD_VERSIONS)[T] : 1;

function payloadVersion<T extends string>(type: T): PayloadVersion<T> {
  return ((WS_PAYLOAD_VERSIONS as Record<string, number>)[type] ?? 1) as PayloadVersion<T>;
}

// Server messages are read by clients that may be older than the server, so they tolerate added
// fields (ADR-0015, G34): `z.object` drops keys it does not know instead of failing.
const envelope = <T extends string, P extends z.ZodType>(type: T, payload: P) =>
  z.object({
    seq: z.int().nonnegative(),
    type: z.literal(type),
    version: z.literal(payloadVersion(type)),
    payload,
  });

export const WsServerMessageSchema = z.discriminatedUnion("type", [
  /**
   * First message after `hello`; `seq` is the connection's current event number. `startId` names
   * this server start (G36): a client that saw another one reloads its state.
   */
  envelope(
    "welcome",
    z.object({
      apiVersion: z.string().min(1),
      build: z.string().min(1),
      startId: z.string().min(1),
      resumed: z.boolean(),
    }),
  ),
  /** Events since `lastSeq` are not available: reload state over HTTP, then continue from `seq`. */
  envelope("resync", z.object({})),
  envelope("job.updated", z.object({ job: JobSchema })),
  /** The job was removed (discarded); clients drop it from their list. */
  envelope("job.removed", z.object({ id: IdSchema })),
  envelope("job.progress", z.object({ id: IdSchema, progress: JobProgressSchema })),
  envelope("job.question", z.object({ id: IdSchema, question: JobQuestionSchema })),
  envelope("plugins.changed", z.object({})),
  envelope("settings.changed", z.object({ revision: z.int().nonnegative() })),
  /** The settings of a plugin changed (API 6.3.0, ADR-0052): read them again when the revision is newer. */
  envelope(
    "plugin.settings.changed",
    z.object({ pluginId: z.string().min(1), revision: z.int().nonnegative() }),
  ),
  /** A saved tab set was stored (with its new `revision`) or deleted (no `revision`): reload the list. */
  /**
   * Per-user data of a feature changed (ADR-0032): a document (`revision`), a collection item stored
   * (`id` and `revision`) or deleted (`id` only). Reload the key when the revision is newer than the
   * one known.
   */
  envelope(
    "userData.changed",
    z.object({ key: z.string().min(1), id: IdSchema.optional(), revision: z.int().nonnegative().optional() }),
  ),
  /** Restart scheduled, cancelled or starting; on `restarting` the client shows its overlay. */
  envelope("system.restart", z.object({ state: RestartStateSchema })),
  /**
   * A screen of a plugin tells what changed (API 6.3, ADR-0050; `ScreenUpdateSchema`, which the client checks), or
   * ended: closed, or with an `error` of the plugin. Clients pass over a `session` they did not open.
   */
  envelope(
    "screen.changed",
    z.object({
      session: IdSchema,
      update: z.json().optional(),
      ended: z.object({ error: ErrorBodySchema.optional() }).optional(),
    }),
  ),
  /** Mounted roots closed while possibly in use; tabs move to the outermost source's folder. */
  envelope(
    "mounts.closed",
    z.object({
      /** Root directories of the closed mounts. */
      roots: z.array(VfsPathSchema).min(1),
      reason: z.enum(["pluginUnavailable", "sourceChanged", "providerFailed"]),
    }),
  ),
]);

export type WsClientMessage = z.infer<typeof WsClientMessageSchema>;
export type WsServerMessage = z.infer<typeof WsServerMessageSchema>;

/**
 * Any server message before its payload is read. A client reads this first, so it can account for
 * the `seq` of an event it cannot understand (G34) instead of seeing a gap.
 */
export const WsEnvelopeSchema = z.object({
  seq: z.int().nonnegative(),
  type: z.string().min(1),
  version: z.int().positive(),
  payload: z.unknown(),
});

const KNOWN_SERVER_TYPES: ReadonlySet<string> = new Set(
  WsServerMessageSchema.options.map((option) => option.shape.type.value),
);

/**
 * A server message as a client reads it, in two steps (G34): the envelope, then the payload by type
 * and version.
 * - `event`: a message this client understands.
 * - `unknownType`: an event type added after this client was built; skip it, keeping its `seq`.
 * - `unknownVersion`: a newer payload version of a known event; reload state over HTTP.
 * - `invalid`: not a valid message at all: a protocol error.
 */
export type WsServerFrame =
  | { readonly kind: "event"; readonly seq: number; readonly message: WsServerMessage }
  | { readonly kind: "unknownType"; readonly seq: number }
  | { readonly kind: "unknownVersion"; readonly seq: number }
  | { readonly kind: "invalid" };

export function readWsServerFrame(data: unknown): WsServerFrame {
  const envelope = WsEnvelopeSchema.safeParse(data);
  if (!envelope.success) return { kind: "invalid" };
  const { seq, type, version } = envelope.data;
  if (!KNOWN_SERVER_TYPES.has(type)) return { kind: "unknownType", seq };
  if (version !== payloadVersion(type)) return { kind: "unknownVersion", seq };
  const message = WsServerMessageSchema.safeParse(data);
  return message.success ? { kind: "event", seq, message: message.data } : { kind: "invalid" };
}
