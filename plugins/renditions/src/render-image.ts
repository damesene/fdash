import type { CallContext, RenditionHandler, RenditionImage } from "@fdash-app/plugin-sdk/server";
import { pluginError } from "@fdash-app/plugin-sdk/server";
import { rgbaToThumbHash } from "thumbhash";
import { base64 } from "./base64.ts";
import type { ImageCodec } from "./codec.ts";
import { type ImageHeader, readImageHeader } from "./image-header.ts";

/** Bytes read first: the header and, in camera files, the EXIF data with its thumbnail. */
const HEAD_BYTES = 64 * 1024;
/** Files larger than this are not decoded (ADR-0034); the core has the same limit. */
const MAX_INPUT_BYTES = 64 * 1024 * 1024;
/** Images with more pixels are not decoded: a decoder would need about 1 GB (spike). */
const MAX_PIXELS = 24_000_000;
/** The core refuses the size of a larger picture, and asks again each time when it is rendered all the same. */
const MAX_EDGE = 65_535;
/** Bytes per `source.read` call. */
const READ_CHUNK = 4 * 1024 * 1024;
/** How far an EXIF thumbnail's aspect ratio may differ from the image's (letterboxed ones do). */
const ASPECT_TOLERANCE = 0.02;

/**
 * The `image` rendition: JPEG, PNG and WebP to WebP at the size asked for, upright, with a
 * ThumbHash. A camera JPEG's own EXIF thumbnail is used when it is at least as large as asked
 * and has the image's shape, so most list thumbnails decode a few kilobytes instead of the photo.
 * Nothing over `MAX_PIXELS` is decoded on either path: the photo's header is checked before its
 * pixels, the thumbnail's before its own, so a forged size cannot make a decoder allocate gigabytes;
 * a photo over the cap with a usable thumbnail still gets a rendition (large camera sensors).
 */
export function renderImage(codecFor: (ctx: CallContext) => Promise<ImageCodec>): RenditionHandler {
  return async (source, ask, ctx) => {
    if (!ask.formats.includes("webp"))
      throw pluginError("unsupported", "This plugin makes WebP renditions only");
    if (source.size > MAX_INPUT_BYTES) throw pluginError("unsupported", "The image file is too large");
    const head = await source.read(0, Math.min(HEAD_BYTES, source.size));
    const header = readImageHeader(head);
    if (header === undefined) throw pluginError("invalidInput", "Not a readable JPEG, PNG or WebP image");
    const codec = await codecFor(ctx);
    const embedded = await embeddedThumbnail(source, head, header, ask.maxEdge);
    if (embedded !== undefined) {
      return finish(
        await codec.render(embedded, {
          maxEdge: ask.maxEdge,
          orientation: header.orientation,
          embedded: true,
        }),
        header,
      );
    }
    if (overPixelCap(header))
      throw pluginError("unsupported", "The image has more than 24 megapixels or an edge over 65,535");
    const input = await readAll(source, head);
    return finish(
      await codec.render(input, { maxEdge: ask.maxEdge, orientation: header.orientation, embedded: false }),
      header,
    );
  };
}

/** Whether decoding an image of this size could need more memory than allowed. */
function overPixelCap(size: { readonly width: number; readonly height: number }): boolean {
  return Math.max(size.width, size.height) > MAX_EDGE || size.width * size.height > MAX_PIXELS;
}

/** EXIF orientations 5 to 8 turn the image a quarter: its upright width is its stored height. */
const QUARTER_TURNS: ReadonlySet<number> = new Set([5, 6, 7, 8]);

function finish(rendered: Awaited<ReturnType<ImageCodec["render"]>>, header: ImageHeader): RenditionImage {
  const { small } = rendered;
  const turned = QUARTER_TURNS.has(header.orientation);
  return {
    format: "webp",
    width: rendered.width,
    height: rendered.height,
    // The upright size of the photo itself, as the rendition is drawn upright.
    sourceSize: turned
      ? { width: header.height, height: header.width }
      : { width: header.width, height: header.height },
    placeholder: {
      format: "thumbhash",
      value: base64(rgbaToThumbHash(small.width, small.height, small.data)),
    },
    bytes: rendered.bytes,
  };
}

/** The EXIF thumbnail's bytes when it can stand in for the image at `maxEdge`. */
async function embeddedThumbnail(
  source: { read(offset: number, length: number): Promise<Uint8Array> },
  head: Uint8Array,
  header: ImageHeader,
  maxEdge: number,
): Promise<Uint8Array | undefined> {
  const at = header.exifThumbnail;
  if (at === undefined) return undefined;
  const bytes =
    at.offset + at.length <= head.length
      ? head.subarray(at.offset, at.offset + at.length)
      : await source.read(at.offset, at.length);
  const thumbnail = readImageHeader(bytes);
  if (thumbnail?.format !== "jpeg" || overPixelCap(thumbnail)) return undefined;
  if (Math.max(thumbnail.width, thumbnail.height) < maxEdge) return undefined;
  const ratio = header.width / header.height;
  const thumbnailRatio = thumbnail.width / thumbnail.height;
  return Math.abs(thumbnailRatio - ratio) / ratio <= ASPECT_TOLERANCE ? bytes : undefined;
}

/** The whole file, read through fdash in chunks after the bytes already read. */
async function readAll(
  source: { readonly size: number; read(offset: number, length: number): Promise<Uint8Array> },
  head: Uint8Array,
): Promise<Uint8Array> {
  if (head.length >= source.size) return head;
  const all = new Uint8Array(source.size);
  all.set(head);
  let at = head.length;
  while (at < source.size) {
    const chunk = await source.read(at, Math.min(READ_CHUNK, source.size - at));
    if (chunk.length === 0) throw pluginError("invalidInput", "The file ended early");
    all.set(chunk, at);
    at += chunk.length;
  }
  return all;
}
