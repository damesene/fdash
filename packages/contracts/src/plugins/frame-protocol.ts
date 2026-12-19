import { z } from "zod";
import { ErrorBodySchema, VfsPathStringSchema } from "../common.ts";
import { KeyChordSchema } from "./manifest.ts";

/**
 * DRAFT for M5: messages between fdash and a plugin page shown in a sandboxed iframe (viewer, side
 * panel; brief 8.7). `postMessage` only; `@fdash/plugin-sdk/web` wraps them for plugin authors.
 * Both sides validate every message and drop invalid ones. The iframe has `sandbox="allow-scripts"`
 * (opaque origin), so file content reaches it only through `file.read` calls, never by URL.
 */
export const FRAME_PROTOCOL_VERSION = 1;

/** Theme as CSS custom properties (`--fd-color-bg: #fff`), applied by the SDK to the page root. */
export const FrameThemeSchema = z.record(z.string().regex(/^--fd-[a-z0-9-]+$/), z.string().max(200));

export const FrameFileSchema = z.object({
  path: VfsPathStringSchema,
  name: z.string().min(1),
  size: z.int().nonnegative().optional(),
  mimeType: z.string().optional(),
});

/** Core calls a plugin page may make. */
export const FRAME_RPC_METHODS = [
  "listDirectory",
  "stat",
  /** `{ path, offset, length }` → `Uint8Array` (at most 1 MiB per call). */
  "file.read",
  /** One of the page's own plugin commands. */
  "invokeCommand",
  "openPath",
  "showMessage",
] as const;

export const HostToFrameSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("init"),
    protocolVersion: z.literal(FRAME_PROTOCOL_VERSION),
    pluginId: z.string().min(1),
    slot: z.enum(["viewer", "sidePanel"]),
    theme: FrameThemeSchema,
    locale: z.string().min(2),
    /** Shortcuts owned by fdash (Escape, F3, tab switching); the SDK forwards them as `key`. */
    appKeys: z.array(KeyChordSchema),
    file: FrameFileSchema.optional(),
  }),
  z.object({ type: z.literal("theme"), theme: FrameThemeSchema }),
  z.object({ type: z.literal("file.show"), file: FrameFileSchema }),
  z.object({
    type: z.literal("event"),
    name: z.enum(["fs.changed", "selection.changed"]),
    payload: z.unknown(),
  }),
  z.object({ type: z.literal("rpc.result"), id: z.int().nonnegative(), result: z.unknown() }),
  z.object({ type: z.literal("rpc.error"), id: z.int().nonnegative(), error: ErrorBodySchema }),
  /** fdash moved focus into the iframe. */
  z.object({ type: z.literal("focus.enter") }),
]);

export const FrameToHostSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ready"), protocolVersion: z.literal(FRAME_PROTOCOL_VERSION) }),
  z.object({
    type: z.literal("rpc.call"),
    id: z.int().nonnegative(),
    method: z.enum(FRAME_RPC_METHODS),
    params: z.unknown(),
  }),
  /** An app-owned shortcut pressed inside the iframe (physical key code plus modifiers). */
  z.object({
    type: z.literal("key"),
    code: z.string().min(1),
    ctrl: z.boolean(),
    alt: z.boolean(),
    shift: z.boolean(),
    meta: z.boolean(),
  }),
  /** The page gives focus back to fdash (for example on Tab past its last control). */
  z.object({ type: z.literal("focus.leave") }),
]);

export type HostToFrame = z.infer<typeof HostToFrameSchema>;
export type FrameToHost = z.infer<typeof FrameToHostSchema>;
