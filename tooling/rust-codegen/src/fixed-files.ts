import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { REPOSITORY_ROOT } from "./sources.ts";

const FOLDER = "rust/vectors";

/** The list of the fixed files with their checksums, as `sha256sum` writes and checks it. */
export const FIXED_LIST = `${FOLDER}/fixed.sha256`;

/** Files that hold what the Node core answered and that nothing makes again (`rust/vectors/README.md`). */
export interface FixedFile {
  /** Relative to the repository. */
  readonly path: string;
  readonly sha256: string;
}

export function fixedFiles(): FixedFile[] {
  const list = readFileSync(join(REPOSITORY_ROOT, FIXED_LIST), "utf8");
  return list
    .trimEnd()
    .split("\n")
    .map((line) => {
      const [, sha256, name] = /^([0-9a-f]{64}) [ *](.+)$/.exec(line) ?? [];
      if (sha256 === undefined || name === undefined) throw new Error(`${FIXED_LIST}: ${line}`);
      return { path: posix.join(FOLDER, name), sha256 };
    });
}

/** Files of the folder with the vectors that the generator leaves alone. */
export const keptFiles = (): ReadonlySet<string> =>
  new Set([FIXED_LIST, `${FOLDER}/README.md`, ...fixedFiles().map(({ path }) => path)]);
