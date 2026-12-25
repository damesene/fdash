import { readdirSync } from "node:fs";
import { expect, it, vi } from "vitest";
import * as rust from "./zip-format.ts";

/** The tests of `plugins/archive-zip/src/zip` as they are, against the format in Rust. */
const ZIP = "../../../plugins/archive-zip/src/zip";

vi.doMock(`${ZIP}/base64.ts`, () => rust.base64);
vi.doMock(`${ZIP}/central-directory.ts`, () => rust.centralDirectory);
vi.doMock(`${ZIP}/compression.ts`, () => rust.compression);
vi.doMock(`${ZIP}/cp437.ts`, () => rust.cp437);
vi.doMock(`${ZIP}/crc32.ts`, () => rust.crc32);
vi.doMock(`${ZIP}/entry-reader.ts`, () => rust.entryReader);
vi.doMock(`${ZIP}/extra-fields.ts`, () => rust.extraFields);
vi.doMock(`${ZIP}/names.ts`, () => rust.names);
vi.doMock(`${ZIP}/precompressed.ts`, () => rust.precompressed);
vi.doMock(`${ZIP}/tree.ts`, () => rust.tree);
vi.doMock(`${ZIP}/utf8.ts`, () => rust.utf8);
vi.doMock(`${ZIP}/writer.ts`, () => rust.writer);

const SHARED = [
  "central-directory.test.ts",
  "compression.test.ts",
  "crc32.test.ts",
  "entry-reader.test.ts",
  "extra-fields.test.ts",
  "names.test.ts",
  "precompressed.test.ts",
  "tree.test.ts",
  "writer.test.ts",
];
/** What only the JavaScript implementation can do wrong. */
const JAVASCRIPT_ONLY = [
  // Its compression is the runtime's, which may lack it.
  "compression-runtime.test.ts",
  // Its writer is a class with promises, which can overlap; in Rust the borrow checker excludes both.
  "writer-calls.test.ts",
];

for (const name of SHARED) await import(`${ZIP}/${name}`);

it("runs every test file or says why not", () => {
  const files = readdirSync(new URL(`${ZIP}/`, import.meta.url));
  expect(files.filter((name) => name.endsWith(".test.ts"))).toEqual([...SHARED, ...JAVASCRIPT_ONLY].sort());
});

it("runs them against the component", async () => {
  const { Crc32 } = (await import(`${ZIP}/crc32.ts`)) as typeof rust.crc32;
  const { ZipWriter } = (await import(`${ZIP}/writer.ts`)) as typeof rust.writer;
  expect(Crc32).toBe(rust.crc32.Crc32);
  expect(ZipWriter).toBe(rust.writer.ZipWriter);
});
