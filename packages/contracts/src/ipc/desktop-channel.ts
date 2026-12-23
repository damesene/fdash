import { z } from "zod";
import { ApiErrorSchema } from "../common.ts";

/**
 * The desktop app's channels (ADR-0006): every message is JSON text, never a structured clone of
 * a large object (the spike measured parsing text 5 to 8 times faster). Bytes never travel in
 * these messages: they go through the `fdash:` scheme, whose bodies are byte frames of at most
 * {@link BYTE_FRAME_MAX_BYTES} with credit-based flow control (ADR-0014).
 */

/** The window's channel to the core: the page sends one of these per message. */
export const DesktopClientMessageSchema = z.discriminatedUnion("type", [
  /** A JSON route of the contracts by its name, with the request parts the HTTP transport reads. */
  z.object({
    type: z.literal("call"),
    id: z.number().int().nonnegative(),
    route: z.string().min(1).max(100),
    request: z.object({
      params: z.record(z.string(), z.string()).optional(),
      query: z.record(z.string(), z.string()).optional(),
      body: z.unknown().optional(),
      baseRevision: z.number().int().nonnegative().optional(),
      idempotencyKey: z.string().max(200).optional(),
    }),
  }),
  /** Opens an event connection (the WebSocket protocol of `ws.ts`, one per `id`). */
  z.object({ type: z.literal("events.open"), id: z.string().min(1).max(64) }),
  /** A message of the event protocol from the page (`hello`, `mounts.inUse`), as JSON text. */
  z.object({ type: z.literal("events.send"), id: z.string().min(1).max(64), text: z.string().max(65_536) }),
  z.object({ type: z.literal("events.close"), id: z.string().min(1).max(64) }),
]);

/**
 * The window buttons' colours a page sends to the main process (`fdash:window-controls`, ADR-0028):
 * exactly two `#rrggbb` values, nothing else.
 */
export const DesktopWindowControlsSchema = z.strictObject({
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  symbolColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
});
export type DesktopWindowControls = z.infer<typeof DesktopWindowControlsSchema>;

/** The API and build version the core runs, as the HTTP headers report them (C3). */
export const DesktopVersionsSchema = z.object({ apiVersion: z.string(), build: z.string() });

/** The core's messages on a window's channel. */
export const DesktopCoreMessageSchema = z.discriminatedUnion("type", [
  /** The answer to `call`: the route's response (validated by the core) or an error body. */
  z.object({
    type: z.literal("reply"),
    id: z.number().int().nonnegative(),
    outcome: z.discriminatedUnion("ok", [
      z.object({ ok: z.literal(true), value: z.unknown() }),
      z.object({ ok: z.literal(false), error: ApiErrorSchema }),
    ]),
    versions: DesktopVersionsSchema,
  }),
  /** A message of the event protocol from the core, as JSON text (checked against `ws.ts` there). */
  z.object({ type: z.literal("events.message"), id: z.string().min(1).max(64), text: z.string() }),
  /** The core ended an event connection (protocol violation or shutdown). */
  z.object({ type: z.literal("events.closed"), id: z.string().min(1).max(64), reason: z.string().max(200) }),
]);

/** The largest byte frame on a scheme request's port (well below the 1 MiB rule of ADR-0014). */
export const BYTE_FRAME_MAX_BYTES = 256 * 1024;
/** Frames a sender may have outstanding before the receiver grants more credit. */
export const BYTE_FRAME_WINDOW = 4;

/**
 * A request of the `fdash:` scheme, sent from the Electron main process to the core with a port of
 * its own: the request body (when `body` is true) and the response travel over that port.
 */
export const SchemeRequestSchema = z.object({
  type: z.literal("request"),
  method: z.string().min(1).max(16),
  url: z.string().max(65_536),
  headers: z.array(z.tuple([z.string().max(256), z.string().max(65_536)])).max(200),
  body: z.boolean(),
});

/**
 * The control frames on a scheme request's port, in both directions; byte frames (binary
 * messages) carry the bodies between them. The responder sends `head`, then bytes, then `end` (or
 * `error`); a receiver grants `credit` for frames it consumed and sends `cancel` when it stops.
 */
export const ByteChannelFrameSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("head"),
    status: z.number().int().min(100).max(599),
    headers: z.array(z.tuple([z.string().max(256), z.string().max(65_536)])).max(200),
  }),
  z.object({ type: z.literal("end") }),
  z.object({ type: z.literal("credit"), frames: z.number().int().positive().max(1024) }),
  z.object({ type: z.literal("cancel") }),
  z.object({ type: z.literal("error"), message: z.string().max(1000) }),
]);

/**
 * The Electron main process's control messages to the core process (with a port where named):
 * a window's channel, a scheme request, or the request to shut down.
 */
export const CoreControlMessageSchema = z.discriminatedUnion("type", [
  /** Carries the core's end of a window's channel. */
  z.object({ type: z.literal("window"), windowId: z.string().min(1).max(64) }),
  /** Carries the core's end of one scheme request's port. */
  z.object({ type: z.literal("scheme"), request: SchemeRequestSchema }),
  z.object({ type: z.literal("shutdown") }),
]);

/** The core process's reports to the main process. */
export const CoreStatusMessageSchema = z.discriminatedUnion("type", [
  /** Started: windows may connect. `version` is the core's build version. */
  z.object({ type: z.literal("ready"), version: z.string() }),
  /** Could not start (an invalid configuration or state file); `message` is for the user. */
  z.object({ type: z.literal("failed"), message: z.string().max(10_000) }),
]);

export type DesktopClientMessage = z.infer<typeof DesktopClientMessageSchema>;
export type DesktopCoreMessage = z.infer<typeof DesktopCoreMessageSchema>;
export type SchemeRequest = z.infer<typeof SchemeRequestSchema>;
export type ByteChannelFrame = z.infer<typeof ByteChannelFrameSchema>;
export type CoreControlMessage = z.infer<typeof CoreControlMessageSchema>;
export type CoreStatusMessage = z.infer<typeof CoreStatusMessageSchema>;
