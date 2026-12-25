import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { WORK_ROOT } from "./work-root.ts";

/**
 * Files of several types for the file type icons and the image and PDF viewers (M5 L5, L7), made
 * here so the repository holds no binary fixtures: `/work/media` with three images (PNG of known
 * sizes, an SVG), a two-page PDF, an audio name, an archive, a file of no known type and a folder
 * named like an image.
 */
export function writeMediaFiles(folder: string = join(WORK_ROOT, "media")): void {
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(join(folder, "album.jpg"), { recursive: true });
  writeFileSync(join(folder, "a-red.png"), png(320, 200, [220, 40, 40]));
  writeFileSync(join(folder, "b-wide.png"), png(1600, 400, [40, 120, 220]));
  writeFileSync(
    join(folder, "c-shape.svg"),
    '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="green"/></svg>\n',
  );
  writeFileSync(join(folder, "guide.pdf"), pdf(["fdash PDF page one", "fdash PDF page two"]));
  writeFileSync(join(folder, "song.mp3"), "not really audio");
  writeFileSync(join(folder, "backup.tar.gz"), "not really an archive");
  writeFileSync(join(folder, "data.bin"), Buffer.from([0, 1, 2, 3]));
}

/**
 * Files whose type only their content tells (ADR-0034 content probe), in `/work/probe`: a `.ts`
 * that is TypeScript, one that is an MPEG transport stream (sync bytes every 188 bytes), a text
 * file and a binary file without an extension, and a PNG named `.txt` (a wrong extension).
 */
export function writeProbeFiles(): void {
  const folder = join(WORK_ROOT, "probe");
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "app.ts"), 'export const greeting = "hello";\n');
  const stream = Buffer.alloc(188 * 4);
  for (let packet = 0; packet < 4; packet += 1) stream[packet * 188] = 0x47;
  writeFileSync(join(folder, "clip.ts"), stream);
  writeFileSync(join(folder, "README"), "Read me first.\n");
  writeFileSync(join(folder, "blob"), Buffer.from([0, 159, 146, 150, 0, 1, 2, 3]));
  writeFileSync(join(folder, "photo.txt"), png(40, 30, [40, 160, 60]));
}

/** Sixty images in `/work/many` (`100.png` to `159.png`): more rows than a panel shows. */
export function writeManyImages(): void {
  const folder = join(WORK_ROOT, "many");
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  for (let n = 100; n < 160; n += 1) writeFileSync(join(folder, `${n}.png`), png(40, 30, [n, 160, 60]));
}

/** Photos for the image viewer's renditions (ADR-0034, viewer use): their own size, in pixels. */
export const PHOTO_SIZE = { width: 2600, height: 1000 } as const;

/**
 * Three photo-sized pictures in `/work/photos` (`p1.png` to `p3.png`), larger than the largest
 * rendition (2048) in pixels and in bytes (about 2 MB each, past what a rendition would weigh), so
 * the viewer shows renditions first and loads an original only when zoom needs it.
 */
export function writePhotoFiles(): void {
  const folder = join(WORK_ROOT, "photos");
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  for (const [index, name] of ["p1.png", "p2.png", "p3.png"].entries()) {
    writeFileSync(join(folder, name), noisyPng(PHOTO_SIZE.width, PHOTO_SIZE.height, index + 1));
  }
}

/** `count` different photos of 1200 by 800 pixels in `folder` (`tooling/startup/compare-desktop.mjs`). */
export function writePhotos(folder: string, count: number): void {
  mkdirSync(folder, { recursive: true });
  for (let n = 1; n <= count; n += 1) writeFileSync(join(folder, `photo-${n}.png`), noisyPng(1200, 800, n));
}

/**
 * A PNG that compresses like a photo, not like a flat colour: a gradient with every fourth row of
 * pseudo-random pixels (a fixed seed, so every run writes the same bytes).
 */
function noisyPng(width: number, height: number, seed: number): Buffer {
  let state = Math.imul(seed, 2_654_435_761) >>> 0;
  const random = () => {
    // 32-bit arithmetic: a product of doubles past 2^53 loses its low bits and the noise repeats,
    // so the file compressed to about 70 KB, less than a rendition, instead of about 2 MB.
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    return state >>> 24;
  };
  const rows: Buffer[] = [];
  for (let y = 0; y < height; y += 1) {
    const row = Buffer.alloc(1 + width * 3);
    for (let x = 0; x < width; x += 1) {
      const shade = Math.round((x / width) * 200 + (y / height) * 55);
      const pixel = y % 4 === 0 ? [random(), random(), random()] : [shade, 255 - shade, (seed * 60) % 256];
      row.set(pixel, 1 + x * 3);
    }
    rows.push(row);
  }
  return pngOf(width, height, Buffer.concat(rows));
}

/** A PNG of one colour (8-bit RGB), written without an image library. */
function png(width: number, height: number, [r, g, b]: readonly [number, number, number]): Buffer {
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x += 1) row.set([r, g, b], 1 + x * 3);
  return pngOf(width, height, Buffer.concat(Array.from({ length: height }, () => row)));
}

/** A PNG of 8-bit RGB rows, each led by its filter byte. */
function pngOf(width: number, height: number, pixels: Buffer): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** A PDF of ten pages that differ in height, the first the lowest, in `/work/mixed`. */
export function writeMixedPdf(): void {
  const folder = join(WORK_ROOT, "mixed");
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  const heights = [200, 595, 900, 595, 1200, 595, 900, 595, 700, 300];
  const pages = heights.map((height) => `A page ${String(height)} high`);
  writeFileSync(join(folder, "mixed.pdf"), pdf(pages, heights));
}

/**
 * A PDF with one line of Helvetica text per page (A5 pages, or of the given heights), with a correct
 * cross-reference table.
 */
function pdf(pages: readonly string[], heights: readonly number[] = []): Buffer {
  const objects: string[] = [];
  const pageIds = pages.map((_, index) => 4 + index * 2);
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${String(id)} 0 R`).join(" ")}] /Count ${String(pages.length)} >>`;
  objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  pages.forEach((text, index) => {
    const id = pageIds[index] ?? 0;
    const height = heights[index] ?? 595;
    const stream = `BT /F1 18 Tf 40 ${String(height - 95)} Td (${text}) Tj ET`;
    objects[id] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 420 ${String(height)}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${String(id + 1)} 0 R >>`;
    objects[id + 1] = `<< /Length ${String(stream.length)} >>\nstream\n${stream}\nendstream`;
  });
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let id = 1; id < objects.length; id += 1) {
    offsets[id] = Buffer.byteLength(out, "latin1");
    out += `${String(id)} 0 obj\n${objects[id] ?? ""}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${String(objects.length)}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id += 1) {
    out += `${String(offsets[id] ?? 0).padStart(10, "0")} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${String(objects.length)} /Root 1 0 R >>\nstartxref\n${String(xref)}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
