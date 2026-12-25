import { createHash } from "node:crypto";
import { type Area, isIn } from "./areas.ts";

/** A file of a commit. */
export interface TreeFile {
  readonly path: string;
  /** Its mode and the hash git has for its content. */
  readonly content: string;
}

/** Reads the output of `git ls-tree -r -z`: `<mode> <type> <hash><tab><path>`. */
export function parseTree(output: string): readonly TreeFile[] {
  return output
    .split("\0")
    .filter((line) => line !== "")
    .map((line) => {
      const tab = line.indexOf("\t");
      if (tab === -1) throw new Error(`git ls-tree answered a line without a path: ${line}`);
      return { path: line.slice(tab + 1), content: line.slice(0, tab) };
    });
}

/** The hash of every file but those in the ignored areas, with their paths. */
export function contentHash(tree: readonly TreeFile[], ignores: readonly Area[]): string {
  const counted = tree.filter(({ path }) => !isIn(ignores, path));
  if (counted.length === 0) throw new Error("No file counts, so the hash would be that of anything");
  const hash = createHash("sha256");
  for (const { path, content } of counted) hash.update(`${content}\0${path}\0`);
  return hash.digest("hex");
}
