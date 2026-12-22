import type { TaskFiles, VfsPath } from "@fdash-app/plugin-sdk/server";
import type { ReadAt } from "./zip/bytes.ts";

/** Ranged reads of a file through fdash (`files.read`), collected into one buffer per range. */
export function rangedReader(files: TaskFiles, path: VfsPath): ReadAt {
  return async (offset, length) => {
    const chunks: Uint8Array[] = [];
    let total = 0;
    for await (const chunk of files.read(path, { offset, length })) {
      chunks.push(chunk);
      total += chunk.length;
    }
    if (chunks.length === 1 && chunks[0] !== undefined) return chunks[0];
    const bytes = new Uint8Array(total);
    let at = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, at);
      at += chunk.length;
    }
    return bytes;
  };
}
