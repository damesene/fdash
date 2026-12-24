import { open, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { crc32, deflateRaw } from "node:zlib";

const deflated = promisify(deflateRaw);

/** Files compressed at once. */
const BATCH = 64;
const UTF8_NAMES = 0x0800;
/** 2025-10-01, 00:00: any valid date will do. */
const DOS_DATE = 0x5b41;

export interface ZipEntry {
  readonly name: string;
  read(): Promise<Buffer>;
}

/** The files of a folder as entries of an archive. */
export async function filesOf(dir: string): Promise<ZipEntry[]> {
  return (await readdir(dir)).sort().map((name) => ({ name, read: () => readFile(join(dir, name)) }));
}

/**
 * Writes an archive of at most 65,535 entries, so without zip64. Not made by the plugin under test: every
 * form of it has to read the same archive.
 */
export async function writeZip(path: string, entries: readonly ZipEntry[]): Promise<void> {
  const file = await open(path, "w");
  try {
    const directory: Buffer[] = [];
    let offset = 0;
    for (let first = 0; first < entries.length; first += BATCH) {
      const packed = await Promise.all(entries.slice(first, first + BATCH).map(pack));
      const parts: Buffer[] = [];
      for (const { name, fields, data } of packed) {
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        fields.copy(local, 4);
        parts.push(local, name, data);
        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4);
        fields.copy(central, 6);
        central.writeUInt32LE(offset, 42);
        directory.push(central, name);
        offset += local.length + name.length + data.length;
      }
      await file.write(Buffer.concat(parts));
    }
    const listed = Buffer.concat(directory);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(listed.length, 12);
    end.writeUInt32LE(offset, 16);
    await file.write(Buffer.concat([listed, end]));
  } finally {
    await file.close();
  }
}

/** The 26 bytes both headers share, from the version needed to the length of the extra field. */
async function pack(entry: ZipEntry): Promise<{ name: Buffer; fields: Buffer; data: Buffer }> {
  const content = await entry.read();
  const name = Buffer.from(entry.name, "utf8");
  const data = content.length === 0 ? content : await deflated(content);
  const fields = Buffer.alloc(26);
  fields.writeUInt16LE(20, 0);
  fields.writeUInt16LE(UTF8_NAMES, 2);
  fields.writeUInt16LE(content.length === 0 ? 0 : 8, 4);
  fields.writeUInt16LE(DOS_DATE, 8);
  fields.writeUInt32LE(crc32(content), 10);
  fields.writeUInt32LE(data.length, 14);
  fields.writeUInt32LE(content.length, 18);
  fields.writeUInt16LE(name.length, 22);
  return { name, fields, data };
}
