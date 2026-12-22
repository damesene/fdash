/** The formats this plugin decodes. */
export type ImageFormat = "jpeg" | "png" | "webp";

/** What the first bytes of an image tell: format, size, orientation and an embedded thumbnail. */
export interface ImageHeader {
  readonly format: ImageFormat;
  readonly width: number;
  readonly height: number;
  /** EXIF orientation 1 to 8 (1: as stored). */
  readonly orientation: number;
  /** The JPEG thumbnail in the EXIF data (IFD1), as an offset and length in the file. */
  readonly exifThumbnail?: { readonly offset: number; readonly length: number };
}

const u16be = (b: Uint8Array, at: number) => ((b[at] ?? 0) << 8) | (b[at + 1] ?? 0);
const u32be = (b: Uint8Array, at: number) => u16be(b, at) * 0x10000 + u16be(b, at + 2);
const u16le = (b: Uint8Array, at: number) => (b[at] ?? 0) | ((b[at + 1] ?? 0) << 8);
const u24le = (b: Uint8Array, at: number) => u16le(b, at) | ((b[at + 2] ?? 0) << 16);
const u32le = (b: Uint8Array, at: number) => u16le(b, at) + u16le(b, at + 2) * 0x10000;
const ascii = (b: Uint8Array, at: number, length: number) =>
  String.fromCharCode(...b.subarray(at, at + length));

/** The image format by its signature, or `undefined`. */
export function sniffFormat(head: Uint8Array): ImageFormat | undefined {
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "jpeg";
  if (ascii(head, 0, 8) === "\u0089PNG\r\n\u001a\n") return "png";
  if (ascii(head, 0, 4) === "RIFF" && ascii(head, 8, 4) === "WEBP") return "webp";
  return undefined;
}

/**
 * Reads the header of a JPEG, PNG or WebP image from its first bytes (64 KiB hold the EXIF data
 * of any camera file), without decoding pixels: the megapixel limit is checked before a decoder
 * allocates anything. `undefined` when the format is unknown or the header is cut or broken.
 */
export function readImageHeader(head: Uint8Array): ImageHeader | undefined {
  const format = sniffFormat(head);
  if (format === "png") {
    if (ascii(head, 12, 4) !== "IHDR") return undefined;
    return sane({ format, width: u32be(head, 16), height: u32be(head, 20), orientation: 1 });
  }
  if (format === "webp") return webpHeader(head);
  if (format === "jpeg") return jpegHeader(head);
  return undefined;
}

function sane(header: ImageHeader): ImageHeader | undefined {
  return header.width > 0 && header.height > 0 ? header : undefined;
}

function webpHeader(head: Uint8Array): ImageHeader | undefined {
  const chunk = ascii(head, 12, 4);
  if (chunk === "VP8 ") {
    // Key frame: 3 bytes tag, start code 9d 01 2a, then 14-bit width and height.
    if (head[23] !== 0x9d || head[24] !== 0x01 || head[25] !== 0x2a) return undefined;
    return sane({
      format: "webp",
      width: u16le(head, 26) & 0x3fff,
      height: u16le(head, 28) & 0x3fff,
      orientation: 1,
    });
  }
  if (chunk === "VP8L") {
    if (head[20] !== 0x2f) return undefined;
    const bits = u32le(head, 21);
    return sane({
      format: "webp",
      width: (bits & 0x3fff) + 1,
      height: ((bits >>> 14) & 0x3fff) + 1,
      orientation: 1,
    });
  }
  if (chunk === "VP8X") {
    return sane({ format: "webp", width: u24le(head, 24) + 1, height: u24le(head, 27) + 1, orientation: 1 });
  }
  return undefined;
}

/** Start-of-frame markers that carry the image size (baseline, progressive, lossless, ...). */
const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

function jpegHeader(head: Uint8Array): ImageHeader | undefined {
  let at = 2;
  let exif: Pick<ImageHeader, "orientation" | "exifThumbnail"> = { orientation: 1 };
  while (at + 4 <= head.length) {
    if (head[at] !== 0xff) return undefined;
    const marker = head[at + 1] ?? 0;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    const length = u16be(head, at + 2);
    if (length < 2) return undefined;
    if (marker === 0xe1 && ascii(head, at + 4, 6) === "Exif\u0000\u0000") {
      exif = readExif(head, at + 10, at + 2 + length) ?? exif;
    }
    if (SOF.has(marker)) {
      return sane({ format: "jpeg", height: u16be(head, at + 5), width: u16be(head, at + 7), ...exif });
    }
    if (marker === 0xda) return undefined;
    at += 2 + length;
  }
  return undefined;
}

/**
 * Orientation (IFD0 tag 0x0112) and the thumbnail (IFD1 tags 0x0201 offset, 0x0202 length) of a
 * TIFF structure at `tiff`, ending at `end`. Offsets in it count from `tiff`.
 */
function readExif(
  b: Uint8Array,
  tiff: number,
  end: number,
): Pick<ImageHeader, "orientation" | "exifThumbnail"> | undefined {
  const order = ascii(b, tiff, 2);
  if (order !== "II" && order !== "MM") return undefined;
  const little = order === "II";
  const u16 = (at: number) => (little ? u16le(b, at) : u16be(b, at));
  const u32 = (at: number) => (little ? u32le(b, at) : u32be(b, at));
  const within = (offset: number, size: number) => offset >= 8 && tiff + offset + size <= end;
  const ifd0 = u32(tiff + 4);
  if (!within(ifd0, 2)) return undefined;
  const entries = (ifd: number) => {
    const count = u16(tiff + ifd);
    if (!within(ifd, 2 + count * 12 + 4)) return { tags: new Map<number, number>(), next: 0 };
    const tags = new Map<number, number>();
    for (let index = 0; index < count; index += 1) {
      const entry = tiff + ifd + 2 + index * 12;
      const type = u16(entry + 2);
      tags.set(u16(entry), type === 3 ? u16(entry + 8) : u32(entry + 8));
    }
    return { tags, next: u32(tiff + ifd + 2 + count * 12) };
  };
  const first = entries(ifd0);
  const rawOrientation = first.tags.get(0x0112) ?? 1;
  const orientation = rawOrientation >= 1 && rawOrientation <= 8 ? rawOrientation : 1;
  if (first.next === 0 || !within(first.next, 2)) return { orientation };
  const second = entries(first.next);
  const offset = second.tags.get(0x0201);
  const length = second.tags.get(0x0202);
  if (offset === undefined || length === undefined || length === 0 || !within(offset, length)) {
    return { orientation };
  }
  return { orientation, exifThumbnail: { offset: tiff + offset, length } };
}
