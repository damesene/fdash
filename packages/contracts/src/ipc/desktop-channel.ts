import { z } from "zod";
import { ApiErrorSchema } from "../common.ts";

/**
 * The desktop app's channels (ADR-0006): every message is JSON text, never a structured clone of
 * a large object (the spike measured parsing text 5 to 8 times faster). Bytes never travel in
 * these messages: they go through the `fdash:` scheme, whose bodies are byte streams of the link to the core
 * (`desktop-link.ts`).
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
      /** The kind of device, as the header `DEVICE_KIND_HEADER` says it over HTTP. */
      device: z.string().max(200).optional(),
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

/** The largest part of a byte stream of the link to the core (well below the 1 MiB rule of ADR-0014). */
export const BYTE_FRAME_MAX_BYTES = 256 * 1024;
/** Parts of that size a sender may have outstanding before the receiver grants more credit. */
export const BYTE_FRAME_WINDOW = 4;

/** The core process's reports to the main process. */
export const CoreStatusMessageSchema = z.discriminatedUnion("type", [
  /** Started: windows may connect. `version` is the core's build version. */
  z.object({ type: z.literal("ready"), version: z.string() }),
  /** Could not start (an invalid configuration or state file); `message` is for the user. */
  z.object({ type: z.literal("failed"), message: z.string().max(10_000) }),
]);

export type DesktopClientMessage = z.infer<typeof DesktopClientMessageSchema>;
export type DesktopCoreMessage = z.infer<typeof DesktopCoreMessageSchema>;
export type CoreStatusMessage = z.infer<typeof CoreStatusMessageSchema>;
