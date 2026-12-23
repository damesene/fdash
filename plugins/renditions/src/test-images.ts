/** Hand-made image headers for the tests: only the bytes the header reader looks at. */

const be16 = (value: number) => [(value >> 8) & 255, value & 255];
const be32 = (value: number) => [...be16(Math.floor(value / 0x10000)), ...be16(value & 0xffff)];
const le16 = (value: number) => [value & 255, (value >> 8) & 255];
const le32 = (value: number) => [...le16(value & 0xffff), ...le16(Math.floor(value / 0x10000))];
const text = (value: string) => [...value].map((char) => char.charCodeAt(0));

/** A JPEG start: SOI, optional APP1 segments, then a baseline SOF0 with the size. */
export function jpeg(width: number, height: number, app1: number[][] = []): Uint8Array {
  const segments = app1.flatMap((body) => [0xff, 0xe1, ...be16(body.length + 2), ...body]);
  const sof = [
    0xff,
    0xc0,
    ...be16(17),
    8,
    ...be16(height),
    ...be16(width),
    3,
    1,
    0x22,
    0,
    2,
    0x11,
    1,
    3,
    0x11,
    1,
  ];
  return Uint8Array.from([0xff, 0xd8, ...segments, ...sof, 0xff, 0xda, 0, 2]);
}

/**
 * An EXIF APP1 body (little-endian TIFF) with an orientation in IFD0 and, when given, a
 * thumbnail in IFD1, stored right after the directories.
 */
export function exif(orientation: number, thumbnail?: Uint8Array): number[] {
  const ifd0 = 8;
  const ifd0Size = 2 + 12 + 4;
  const ifd1 = ifd0 + ifd0Size;
  const ifd1Size = 2 + 2 * 12 + 4;
  const data = ifd1 + ifd1Size;
  const tiff = [
    ...text("II"),
    ...le16(42),
    ...le32(ifd0),
    ...le16(1),
    ...le16(0x0112),
    ...le16(3),
    ...le32(1),
    ...le16(orientation),
    0,
    0,
    ...le32(thumbnail === undefined ? 0 : ifd1),
  ];
  if (thumbnail !== undefined) {
    tiff.push(
      ...le16(2),
      ...[...le16(0x0201), ...le16(4), ...le32(1), ...le32(data)],
      ...[...le16(0x0202), ...le16(4), ...le32(1), ...le32(thumbnail.length)],
      ...le32(0),
      ...thumbnail,
    );
  }
  return [...text("Exif"), 0, 0, ...tiff];
}

export function png(width: number, height: number): Uint8Array {
  return Uint8Array.from([
    0x89,
    ...text("PNG\r\n\u001a\n"),
    ...be32(13),
    ...text("IHDR"),
    ...be32(width),
    ...be32(height),
    8,
    6,
    0,
    0,
    0,
  ]);
}

export function webp(chunk: "VP8 " | "VP8L" | "VP8X", width: number, height: number): Uint8Array {
  const head = [...text("RIFF"), ...le32(100), ...text("WEBP"), ...text(chunk), ...le32(20)];
  if (chunk === "VP8 ")
    return Uint8Array.from([...head, 0, 0, 0, 0x9d, 0x01, 0x2a, ...le16(width), ...le16(height)]);
  if (chunk === "VP8L") {
    const bits = (width - 1) | ((height - 1) << 14);
    return Uint8Array.from([...head, 0x2f, ...le32(bits >>> 0)]);
  }
  return Uint8Array.from([
    ...head,
    0,
    0,
    0,
    0,
    ...le16((width - 1) & 0xffff),
    (width - 1) >> 16,
    ...le16((height - 1) & 0xffff),
    (height - 1) >> 16,
  ]);
}
