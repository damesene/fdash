// Deterministic inputs shared by every variant.
const EXTS = ["jpg", "PNG", "mkv", "txt", "zip", "tar.gz", "", "nfo", "srt", "Mp4"];

export function makeEntries(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const ext = EXTS[i % EXTS.length];
    const base = i % 97 === 0 ? `.hidden-${i}` : `file-${String(i).padStart(5, "0")}-žluťoučký`;
    out.push({ name: ext === "" ? base : `${base}.${ext}`, size: i * 4099, isDir: i % 50 === 0 });
  }
  return out;
}

export function pngHeader() {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(1920, 16);
  b.writeUInt32BE(1080, 20);
  return b;
}

export function jpegHeader() {
  // SOI, APP0 (16 bytes), SOF0 with height 3000 and width 4000.
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x10, ...Buffer.from("JFIF\0"), 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  const sof = Buffer.from([
    0xff, 0xc0, 0x00, 0x11, 8, 0x0b, 0xb8, 0x0f, 0xa0, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1,
  ]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof]);
}

const CHUNK = 1 << 20;
const base = Buffer.alloc(CHUNK);
for (let i = 0; i < CHUNK; i++) base[i] = (i * 2654435761) >>> 24;

/** `total` bytes generated in memory in 1 MiB chunks; each chunk differs in its first 4 bytes. */
export async function* chunks(total) {
  for (let off = 0, n = 0; off < total; off += CHUNK, n++) {
    const c = Buffer.from(base.subarray(0, Math.min(CHUNK, total - off)));
    c.writeUInt32BE(n >>> 0, 0);
    yield c;
  }
}
