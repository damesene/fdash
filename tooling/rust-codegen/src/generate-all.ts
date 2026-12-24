import { GENERATED_FOLDER, type GeneratedFile, generateContracts } from "./generate.ts";
import { Registry } from "./registry.ts";
import { contractFunctionVectors } from "./vectors/contract-functions.ts";
import { domainVectors } from "./vectors/domain/domain-vectors.ts";
import { jsonVectors } from "./vectors/json-vectors.ts";
import { patternTexts } from "./vectors/pattern-texts.ts";
import { schemaList, schemaVectors } from "./vectors/schema-vectors.ts";
import { sharedValues } from "./vectors/shared-values.ts";

/** How many values of a schema the committed vectors have at most. */
export const VALUES_PER_SCHEMA = 24;

/** Folders that hold nothing but generated files. */
export const GENERATED_FOLDERS = [GENERATED_FOLDER, "rust/vectors"];

export async function generateAll(
  valuesPerSchema = VALUES_PER_SCHEMA,
  domainSeed = "",
): Promise<GeneratedFile[]> {
  const registry = new Registry();
  const patterns = await patternTexts(registry);
  return [
    ...generateContracts(registry),
    schemaList(registry),
    ...schemaVectors(registry, patterns, valuesPerSchema),
    jsonVectors(valuesPerSchema * 10),
    contractFunctionVectors(registry, patterns, valuesPerSchema * 5),
    sharedValues(),
    ...domainVectors(valuesPerSchema * 4, domainSeed),
  ];
}
