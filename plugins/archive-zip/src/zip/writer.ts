import type { PathSegment } from "@fdash-app/plugin-sdk/server";
import { concatBytes } from "./bytes.ts";
import { deflateRaw } from "./compression.ts";
import { Crc32 } from "./crc32.ts";
import { msToDos } from "./dos-time.ts";
import { METHOD_DEFLATE, METHOD_STORED } from "./entry-reader.ts";
import { MAX_U16, MAX_U32 } from "./extra-fields.ts";
import { encodeEntryName, FLAG_UTF8 } from "./names.ts";
import {
  centralRecord,
  dataDescriptor,
  endRecord,
  type LocalHeaderFields,
  localHeader,
  type WrittenEntry,
  zip64EndRecords,
} from "./writer-records.ts";

const FLAG_DATA_DESCRIPTOR = 0x0008;
/** Files announced at least this large get ZIP64 local headers and data descriptors. */
const ZIP64_THRESHOLD = 0xffff_0000;
const CENTRAL_BATCH = 64 * 1024;

export interface ZipWriterOptions {
  /**
   * For tests only: write ZIP64 records everywhere (local extra fields, central directory extra
   * fields, end records with sentinels), as `zip -fz` does, while sizes are small.
   */
  readonly forceZip64?: boolean;
}

export interface AddFileOptions {
  /** Store instead of deflating (already compressed data). Empty files are always stored. */
  readonly store?: boolean;
}

/**
 * Writes a zip archive front to back through `write` (no seeking): each entry is a local header,
 * its data and a data descriptor; `finish` writes the central directory and the end records.
 * Calls must not overlap: await each one before the next.
 */
export class ZipWriter {
  readonly #write: (chunk: Uint8Array) => Promise<void>;
  readonly #force: boolean;
  readonly #entries: WrittenEntry[] = [];
  #bytesWritten = 0;
  #state: "open" | "busy" | "finished" = "open";

  constructor(write: (chunk: Uint8Array) => Promise<void>, options: ZipWriterOptions = {}) {
    this.#write = write;
    this.#force = options.forceZip64 ?? false;
  }

  /** Bytes passed to `write` so far. */
  get bytesWritten(): number {
    return this.#bytesWritten;
  }

  async addDirectory(segments: readonly PathSegment[], mtimeMs: number): Promise<void> {
    await this.#exclusive(async () => {
      const fields: LocalHeaderFields = {
        name: encodeEntryName(segments, true),
        flags: FLAG_UTF8,
        method: METHOD_STORED,
        dos: msToDos(mtimeMs),
        mtimeMs,
        zip64: this.#force,
      };
      const offset = this.#bytesWritten;
      await this.#emit(localHeader(fields));
      this.#entries.push({
        ...fields,
        isDirectory: true,
        crc32: 0,
        compressedSize: 0,
        uncompressedSize: 0,
        offset,
      });
    });
  }

  /**
   * Adds a file whose data is streamed from `data`. `size` (from stat) only decides whether the
   * entry is written as ZIP64; the data may deliver a different length, but a non-ZIP64 entry that
   * grows to 4 GiB fails.
   */
  async addFile(
    segments: readonly PathSegment[],
    mtimeMs: number,
    size: number,
    data: AsyncIterable<Uint8Array>,
    options: AddFileOptions = {},
  ): Promise<void> {
    await this.#exclusive(async () => {
      const store = options.store === true || size === 0;
      const fields: LocalHeaderFields = {
        name: encodeEntryName(segments, false),
        flags: FLAG_UTF8 | FLAG_DATA_DESCRIPTOR,
        method: store ? METHOD_STORED : METHOD_DEFLATE,
        dos: msToDos(mtimeMs),
        mtimeMs,
        zip64: this.#force || size >= ZIP64_THRESHOLD,
      };
      const offset = this.#bytesWritten;
      await this.#emit(localHeader(fields));
      const crc = new Crc32();
      let uncompressedSize = 0;
      const counted = async function* () {
        for await (const chunk of data) {
          crc.update(chunk);
          uncompressedSize += chunk.length;
          yield chunk;
        }
      };
      const dataStart = this.#bytesWritten;
      for await (const chunk of store ? counted() : deflateRaw(counted())) await this.#emit(chunk);
      const compressedSize = this.#bytesWritten - dataStart;
      if (!fields.zip64 && (compressedSize >= MAX_U32 || uncompressedSize >= MAX_U32))
        throw new Error(
          "The file grew past 4 GiB after it was announced smaller; the archive cannot hold it",
        );
      const crc32 = crc.digest();
      await this.#emit(dataDescriptor(crc32, compressedSize, uncompressedSize, fields.zip64));
      this.#entries.push({ ...fields, isDirectory: false, crc32, compressedSize, uncompressedSize, offset });
    });
  }

  /** Writes the central directory and the end records. The writer cannot be used afterwards. */
  async finish(): Promise<void> {
    await this.#exclusive(async () => {
      const offset = this.#bytesWritten;
      let batch: Uint8Array[] = [];
      let batchSize = 0;
      for (const entry of this.#entries) {
        const record = centralRecord(entry, this.#force);
        batch.push(record);
        batchSize += record.length;
        if (batchSize >= CENTRAL_BATCH) {
          await this.#emitAll(batch);
          batch = [];
          batchSize = 0;
        }
      }
      await this.#emitAll(batch);
      const summary = { entryCount: this.#entries.length, offset, size: this.#bytesWritten - offset };
      const zip64 =
        this.#force || summary.entryCount >= MAX_U16 || summary.offset >= MAX_U32 || summary.size >= MAX_U32;
      if (zip64) await this.#emit(zip64EndRecords(summary, this.#bytesWritten));
      await this.#emit(endRecord(summary, this.#force));
    });
    this.#state = "finished";
  }

  async #exclusive(work: () => Promise<void>): Promise<void> {
    if (this.#state !== "open")
      throw new Error(this.#state === "busy" ? "ZipWriter calls must not overlap" : "ZipWriter is finished");
    this.#state = "busy";
    try {
      await work();
    } finally {
      if (this.#state === "busy") this.#state = "open";
    }
  }

  async #emitAll(chunks: readonly Uint8Array[]): Promise<void> {
    if (chunks.length === 0) return;
    const joined = concatBytes(chunks);
    await this.#emit(joined);
  }

  async #emit(chunk: Uint8Array): Promise<void> {
    await this.#write(chunk);
    this.#bytesWritten += chunk.length;
  }
}
