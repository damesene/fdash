import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

/** Untimed checks that an operation did on disk what the core said: a wrong result is no result. */

export async function fileDigest(bytes: AsyncIterable<Uint8Array>): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of bytes) hash.update(chunk);
  return hash.digest("hex");
}

const digests = new WeakMap<Buffer, Map<number, string>>();

/** The digest of `size` bytes of the repeated `pattern`, as `writeBigFile` and an upload send them. */
export function patternDigest(pattern: Buffer, size: number): string {
  const known = digests.get(pattern) ?? new Map<number, string>();
  digests.set(pattern, known);
  let digest = known.get(size);
  if (digest === undefined) {
    const hash = createHash("sha256");
    for (let at = 0; at < size; at += pattern.length) hash.update(pattern.subarray(0, size - at));
    digest = hash.digest("hex");
    known.set(size, digest);
  }
  return digest;
}

export async function expectContent(path: string, digest: string): Promise<void> {
  if ((await fileDigest(createReadStream(path))) !== digest) throw new Error(`${path} has other content`);
}

export async function expectSameFile(expected: string, actual: string): Promise<void> {
  await expectContent(actual, await fileDigest(createReadStream(expected)));
}

/** Both folders hold the same files with the same content (one level, as the fixtures are). */
export async function expectSameFolder(expected: string, actual: string): Promise<void> {
  const names = (await readdir(expected)).sort();
  const found = (await readdir(actual)).sort();
  if (names.join("/") !== found.join("/"))
    throw new Error(`${actual} holds ${found.length} entries, expected the ${names.length} of ${expected}`);
  const remaining = names.values();
  const compare = async (): Promise<void> => {
    for (const name of remaining) {
      const [left, right] = await Promise.all([readFile(join(expected, name)), readFile(join(actual, name))]);
      if (!left.equals(right)) throw new Error(`${join(actual, name)} has other content`);
    }
  };
  await Promise.all(Array.from({ length: 32 }, compare));
}

export async function expectGone(path: string): Promise<void> {
  const left = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  if (left !== undefined) throw new Error(`${path} is still there`);
}
