import { z } from "zod";
import { BYTE_FRAME_MAX_BYTES, BYTE_FRAME_WINDOW } from "./desktop-channel.ts";
import { MAX_STREAM_ID } from "./link-frames.ts";

/**
 * The link between the desktop app and a native core (ADR-0041, docs/progress/rust-desktop.md): JSON
 * messages and byte streams in the frames of `link-frames.ts`, over the core's stdin and stdout. One link
 * serves every window. The messages of a window's channel (`desktop-channel.ts`) pass through as text.
 *
 * Byte streams have credit: a sender has at most {@link LINK_STREAM_WINDOW_BYTES} of a stream unread
 * at the receiver, which grants more with `stream.credit` as its reader takes bytes. So a stopped reader
 * holds up its own stream only. More unread bytes than that are a protocol error that ends the link. This
 * credit is stricter than that of the frames, which never holds up a stream here. A stream is announced by
 * the message that names its id, before or after its first frame.
 */

/** Unread bytes a sender may have on one stream (1 MiB). */
export const LINK_STREAM_WINDOW_BYTES = BYTE_FRAME_MAX_BYTES * BYTE_FRAME_WINDOW;

/**
 * A window's text up to this length (UTF-16 units) travels in `window.message`, a longer one as a byte stream
 * (`window.stream`): escaped in a JSON message it would keep the main process busy for longer.
 */
export const LINK_TEXT_MAX_LENGTH = 65_536;

const WindowIdSchema = z.string().min(1).max(64);
const StreamIdSchema = z.number().int().min(1).max(MAX_STREAM_ID);
const SchemeRequestIdSchema = z.number().int().nonnegative();
const LinkHeadersSchema = z.array(z.tuple([z.string().max(256), z.string().max(65_536)])).max(200);

/** One text of a window's channel. Texts of a window are delivered in the order of their messages. */
const WindowMessageSchema = z.object({
  type: z.literal("window.message"),
  windowId: WindowIdSchema,
  text: z.string(),
});
/** The same for a long text: the UTF-8 bytes of stream `stream`. */
const WindowStreamSchema = z.object({
  type: z.literal("window.stream"),
  windowId: WindowIdSchema,
  stream: StreamIdSchema,
});
/** The receiver of the sender's stream `stream` has read `bytes` more. */
const StreamCreditSchema = z.object({
  type: z.literal("stream.credit"),
  stream: StreamIdSchema,
  bytes: z.number().int().min(1).max(LINK_STREAM_WINDOW_BYTES),
});
/** The receiver reads no more of the sender's stream `stream`; the sender ends or aborts it. */
const StreamCancelSchema = z.object({ type: z.literal("stream.cancel"), stream: StreamIdSchema });

/** The app's messages to the core. */
export const DesktopLinkClientMessageSchema = z.discriminatedUnion("type", [
  /** The first message: what the core needs to start. Not on the command line, which other users can read. */
  z.object({
    type: z.literal("start"),
    /** Where the core keeps `fdash.yaml`, its state files and the job database. */
    stateDir: z.string().min(1),
    /** The application folder (`apps/`, `plugins/`). */
    appDir: z.string().min(1),
    /** The home folder, the root of a first `fdash.yaml`. */
    homeDir: z.string().min(1),
    /** The executable that runs plugin hosts: Electron, in Node mode. */
    node: z.string().min(1),
    version: z.string().max(100),
  }),
  z.object({ type: z.literal("shutdown") }),
  /** A page got a new channel. Its id is never used again, so nothing late reaches another page. */
  z.object({ type: z.literal("window.open"), windowId: WindowIdSchema }),
  /** The page reloaded, closed or crashed: its event sessions end. */
  z.object({ type: z.literal("window.closed"), windowId: WindowIdSchema }),
  WindowMessageSchema,
  WindowStreamSchema,
  /** A request of the `fdash:` scheme; `body` is the stream of its body, when it has one. */
  z.object({
    type: z.literal("scheme.request"),
    id: SchemeRequestIdSchema,
    method: z.string().min(1).max(16),
    url: z.string().max(65_536),
    headers: LinkHeadersSchema,
    body: StreamIdSchema.optional(),
  }),
  /** The page gave a request up before its `scheme.head`; afterwards it cancels the stream. */
  z.object({ type: z.literal("scheme.cancel"), id: SchemeRequestIdSchema }),
  StreamCreditSchema,
  StreamCancelSchema,
]);

/** The core's messages to the app. */
export const DesktopLinkCoreMessageSchema = z.discriminatedUnion("type", [
  /** Started: windows may connect. `version` is the core's build version. */
  z.object({ type: z.literal("ready"), version: z.string() }),
  /** Could not start (an invalid configuration or state file); `message` is for the user. */
  z.object({ type: z.literal("failed"), message: z.string().max(10_000) }),
  WindowMessageSchema,
  WindowStreamSchema,
  /** The answer to a scheme request; `body` is the stream of its body, when it has one. */
  z.object({
    type: z.literal("scheme.head"),
    id: SchemeRequestIdSchema,
    status: z.number().int().min(100).max(599),
    headers: LinkHeadersSchema,
    body: StreamIdSchema.optional(),
  }),
  StreamCreditSchema,
  StreamCancelSchema,
]);

export type DesktopLinkClientMessage = z.infer<typeof DesktopLinkClientMessageSchema>;
export type DesktopLinkCoreMessage = z.infer<typeof DesktopLinkCoreMessageSchema>;
