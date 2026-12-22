import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { WIT_DIR, type WitSource } from "./generate.ts";

/** The repository root, from this file's location (`tooling/wit-codegen/src`). */
export const REPOSITORY_ROOT = join(import.meta.dirname, "..", "..", "..");

/** The `.wit` files of the plugin runtime package. */
export async function readWitSources(root = REPOSITORY_ROOT): Promise<WitSource[]> {
  const dir = join(root, WIT_DIR);
  const names = (await readdir(dir)).filter((name) => name.endsWith(".wit")).sort();
  return Promise.all(names.map(async (name) => ({ name, source: await readFile(join(dir, name), "utf8") })));
}

/**
 * Text compared by the staleness check: generated files are written through Biome's formatter, so
 * whitespace, trailing commas and a union's leading `|` may differ from the raw generator output.
 */
export function normalizeGenerated(text: string): string {
  return text
    .replace(/\s+/g, "")
    .replace(/,(?=[)\]}>])/g, "")
    .replace(/([=(<:,])\|/g, "$1")
    .replace(/;(?=})/g, "");
}
