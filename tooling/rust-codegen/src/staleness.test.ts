import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { GeneratedFile } from "./generate.ts";
import { GENERATED_FOLDERS, generateAll, generatedFiles } from "./generate-all.ts";
import { REPOSITORY_ROOT } from "./sources.ts";

/** The first line of a file that is not as generated. */
async function firstDifference({ path, content }: GeneratedFile): Promise<string | undefined> {
  const committed = await readFile(join(REPOSITORY_ROOT, path), "utf8").catch(() => "");
  if (committed === content) return undefined;
  const lines = committed.split("\n");
  const at = content.split("\n").findIndex((line, index) => line !== lines[index]);
  return `${path}:${at + 1}`;
}

/** Regenerates in memory with Node only, so a change of the contracts is noticed without Rust. */
describe("generated Rust contracts and vectors", () => {
  it("match the TypeScript (run `pnpm gen:rust-contracts` after changing it)", async () => {
    const files = await generateAll();
    const differences = await Promise.all(files.map(firstDifference));
    expect(differences.filter((difference) => difference !== undefined)).toEqual([]);

    const present = await generatedFiles();
    const expected = files.map(({ path }) => path).filter(inFolders);
    expect(present.sort()).toEqual(expected.sort());
  });
});

const inFolders = (path: string) => GENERATED_FOLDERS.some((folder) => path.startsWith(`${folder}/`));
