import { readdir } from "node:fs/promises";
import { join, relative } from "node:path";
import { keptFiles } from "./fixed-files.ts";
import { GENERATED_FOLDER, type GeneratedFile, generateContracts } from "./generate.ts";
import { Registry } from "./registry.ts";
import { REPOSITORY_ROOT } from "./sources.ts";
import { contractFunctionVectors } from "./vectors/contract-functions.ts";
import { jsonVectors } from "./vectors/json-vectors.ts";
import { patternTexts } from "./vectors/pattern-texts.ts";
import { schemaList, schemaVectors } from "./vectors/schema-vectors.ts";
import { sharedValues } from "./vectors/shared-values.ts";

/** How many values of a schema the committed vectors have at most. */
export const VALUES_PER_SCHEMA = 24;

/** Folders that hold nothing but generated files and those of `fixed-files.ts`. */
export const GENERATED_FOLDERS = [GENERATED_FOLDER, "rust/vectors"];

export async function generateAll(valuesPerSchema = VALUES_PER_SCHEMA): Promise<GeneratedFile[]> {
  const registry = new Registry();
  const patterns = await patternTexts(registry);
  return [
    ...generateContracts(registry),
    schemaList(registry),
    ...schemaVectors(registry, patterns, valuesPerSchema),
    jsonVectors(valuesPerSchema * 10),
    contractFunctionVectors(registry, patterns, valuesPerSchema * 5),
    sharedValues(),
  ];
}

/** The committed files that the generator made, by its folders. */
export async function generatedFiles(): Promise<string[]> {
  const kept = keptFiles();
  const lists = GENERATED_FOLDERS.map(async (folder) => {
    const entries = await readdir(join(REPOSITORY_ROOT, folder), { recursive: true, withFileTypes: true });
    const files = entries.filter((entry) => entry.isFile());
    return files.map(({ parentPath, name }) =>
      relative(REPOSITORY_ROOT, join(parentPath, name)).replaceAll("\\", "/"),
    );
  });
  return (await Promise.all(lists)).flat().filter((path) => !kept.has(path));
}
