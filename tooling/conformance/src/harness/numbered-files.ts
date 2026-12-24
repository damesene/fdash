import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";
import { at, type TestOperation } from "./operations.ts";

/** Files `f0000.txt`, `f0001.txt` and so on, each with a content that names it. */
export const nameOf = (index: number) => `f${String(index).padStart(4, "0")}.txt`;
export const contentOf = (index: number) => `content of ${index}`;

export async function makeFiles(folder: string, count: number): Promise<void> {
  await mkdir(folder, { recursive: true });
  for (let index = 0; index < count; index += 1)
    await writeFile(join(folder, nameOf(index)), contentOf(index));
}

/** One operation per file, from `media/<from>` to a folder. */
export function eachFile(
  type: "copy" | "move",
  count: number,
  from: string,
  to: readonly [rootId: string, ...segments: string[]],
): TestOperation[] {
  return Array.from({ length: count }, (_, index) => ({
    type,
    from: at("media", from, nameOf(index)),
    to: at(...to, nameOf(index)),
  }));
}

/** Expects the first `count` files in the folder with their contents, and nothing else. */
export async function expectFiles(folder: string, count: number): Promise<void> {
  const expected = Array.from({ length: count }, (_, index) => nameOf(index));
  // Whole, so a failure says what is there too many: a temporary file or a numbered copy.
  expect((await readdir(folder)).sort()).toEqual(expected);
  const contents = await Promise.all(expected.map((name) => readFile(join(folder, name), "utf8")));
  expect(contents).toEqual(expected.map((_, index) => contentOf(index)));
}
