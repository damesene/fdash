import { z } from "zod";
import { VfsPathSchema } from "../common.ts";
import type { RouteContract } from "./route.ts";

/** The most items one hints request asks about (a screen of rows and a margin). */
export const MAX_FILE_HINTS = 200;
/** The longest a rendition token is valid (ADR-0034 amendment 2026-12-23, owner decision). */
export const RENDITION_TOKEN_LIFE_MS = 24 * 60 * 60 * 1000;
/** Tokens given within one step share their expiry and URL; clients refresh hints this often. */
export const RENDITION_TOKEN_STEP_MS = 6 * 60 * 60 * 1000;

/**
 * A placeholder shown at once while a rendition loads (ADR-0034), named by its format so another
 * can be added without a migration: `thumbhash` is a ThumbHash in base64 (about 25 bytes).
 */
export const PlaceholderSchema = z.object({
  format: z.string().min(1).max(32),
  value: z.string().min(1).max(256),
});

/** An image's size in pixels. */
export const PixelSizeSchema = z.object({
  width: z.int().positive().max(65_535),
  height: z.int().positive().max(65_535),
});

/**
 * What the core knows of a file's rendition at the requested size:
 * - `ready`: made and cached;
 * - `available`: a rendition plugin covers the file; reading `token` makes it (and caches it);
 * - `failed`: the plugin could not make it (a broken or too large file); remembered until the file
 *   or the plugin changes, so the type icon stays;
 * - `none`: no rendition plugin covers the file.
 * `token` belongs to `GET /fs/rendition` and changes with the file, the plugin version, the size
 * and every {@link RENDITION_TOKEN_STEP_MS}; it expires {@link RENDITION_TOKEN_LIFE_MS} after the
 * start of its step at the latest (18 to 24 hours after it was given), so a client asks for hints
 * again within a step and once more when reading a token fails.
 */
export const RenditionHintSchema = z.object({
  state: z.enum(["ready", "available", "failed", "none"]),
  token: z.string().min(1).max(4096).optional(),
  /**
   * With `ready` or `available`: a placeholder from a rendition of the file at any size the core
   * holds (the list's thumbnail brings one a viewer can show at once), when the plugin gave one.
   */
  placeholder: PlaceholderSchema.optional(),
  /**
   * With `ready` or `available` (API 5.5.0): the source image's own size, when a cached rendition
   * of the file tells it; a viewer zooms by it and loads the original only when it is larger.
   */
  pixelSize: PixelSizeSchema.optional(),
  /** The size bucket the core chose (its `RenditionSizePolicy`), absent with `none`. */
  edge: z.int().positive().optional(),
});

/** One item of a hints request: a file, and whether to probe its content and look up a rendition. */
const FileHintRequestItemSchema = z.object({
  path: VfsPathSchema,
  /** Probe the content (a missing or ambiguous extension): the answer's `contentType`. */
  probe: z.boolean().optional(),
  /**
   * With `probe` (API 5.5.0): when no file type declaring the extension matches the content, also
   * try the other types' magic rules, so a wrong extension is found (opening a file, Info). The
   * list leaves it out: it probes only missing or ambiguous extensions.
   */
  anyType: z.boolean().optional(),
  /** Look up a rendition (thumbnails are on): the answer's `rendition`. */
  rendition: z.boolean().optional(),
  /**
   * With `rendition` (API 5.6.0): when no placeholder of the file is cached, the core makes its
   * smallest rendition now, so the answer carries the placeholder and the source's pixel size. A
   * viewer's host asks it for the file it opens, so the viewer does not depend on a list having
   * shown thumbnails; at most one item per request.
   */
  facts: z.boolean().optional(),
});

/** The answer for one item, in request order. */
export const FileHintSchema = z.object({
  /** Asked with `probe`: the file type whose content rule matched, or `null` for none. */
  contentType: z.string().max(64).nullable().optional(),
  /** Asked with `rendition`. */
  rendition: RenditionHintSchema.optional(),
  /** The file could not be read or stated (gone, no access): nothing else is given. */
  error: z.string().max(64).optional(),
});

/** Placeholders, rendition states and content probes for rows in view (ADR-0034, API 5.3.0). */
export const renditionRoutes = {
  /**
   * Batch hints for the rows a list shows: rendition state, URL token and placeholder per file,
   * and the content probe for files whose extension is missing or ambiguous. Reads at most the
   * first 8 KiB of a probed file; runs plugin code only for the one item asking `facts`, whose
   * smallest rendition it makes when no placeholder is cached. `edge` is the longest edge the client
   * shows, in device pixels; the core picks the size bucket. At most {@link MAX_FILE_HINTS} items.
   * Safe to repeat: no idempotency key is needed.
   */
  fileHints: {
    method: "POST",
    path: "/fs/hints",
    body: z.object({
      items: z.array(FileHintRequestItemSchema).max(MAX_FILE_HINTS),
      edge: z.int().min(1).max(16_384),
    }),
    response: z.object({ items: z.array(FileHintSchema) }),
    // A POST for its body of paths; it changes nothing but needs the CSRF header like every POST.
    mutating: true,
  },
  /**
   * The rendition a hint's token names, made on demand by the rendition plugin and cached
   * (ADR-0034). WebP, JPEG or PNG bytes, cached by the browser `immutable` until the token expires
   * (`max-age` of the time left), `Access-Control-Allow-Origin: *` (viewer pages have an opaque
   * origin) and `nosniff`; no identity, the token names the user. `PERMISSION_DENIED` for an
   * expired or foreign token (ask for hints again), `NOT_FOUND` when the file changed since the
   * token was made, `UNSUPPORTED` when the plugin could not make it (cached as a failure).
   */
  renditionContent: {
    method: "GET",
    path: "/fs/rendition",
    query: z.object({ token: z.string().min(1).max(4096) }),
    response: null,
    mutating: false,
    streaming: "response",
    identity: "none",
  },
} as const satisfies Record<string, RouteContract>;

export type PlaceholderDto = z.infer<typeof PlaceholderSchema>;
export type PixelSizeDto = z.infer<typeof PixelSizeSchema>;
export type RenditionHintDto = z.infer<typeof RenditionHintSchema>;
export type FileHintDto = z.infer<typeof FileHintSchema>;
