import { readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const REPOSITORY_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const CONTRACTS = join(REPOSITORY_ROOT, "packages/contracts/src");

/** Where the exports of the contracts are declared, so that Rust has the same modules and names. */
export interface ContractSources {
  /** The Rust module of an exported constant: the name of its TypeScript file. */
  readonly moduleOf: ReadonlyMap<string, string>;
  /** The TypeScript type of a schema (`VfsPathSchema` to `VfsPathDto`), when it has a name of its own. */
  readonly typeOf: ReadonlyMap<string, string>;
  /** The file of each Rust module, relative to the repository. */
  readonly files: ReadonlyMap<string, string>;
}

/** Runtime files repeat names of the other files: their exports are looked up apart. */
export function readSources(runtime: boolean): ContractSources {
  const moduleOf = new Map<string, string>();
  const typeOf = new Map<string, string>();
  const files = new Map<string, string>();
  const paths = readdirSync(CONTRACTS, { recursive: true, encoding: "utf8" })
    .map((path) => path.replaceAll("\\", "/"))
    .filter((path) => path.endsWith(".ts") && !path.endsWith(".test.ts"))
    .filter((path) => path.startsWith("generated/") === runtime)
    .sort();
  for (const path of paths) {
    const module = moduleName(path);
    const text = readFileSync(join(CONTRACTS, path), "utf8");
    const names = [...text.matchAll(/^export const (\w+)/gm)].map((match) => match[1] ?? "");
    if (names.length > 0 && files.has(module)) throw new Error(`Two files make the Rust module ${module}`);
    if (names.length > 0) files.set(module, `packages/contracts/src/${path}`);
    for (const name of names) moduleOf.set(name, module);
    for (const match of text.matchAll(/^export type (\w+) = z\.(?:infer|output)<typeof (\w+)>;/gm)) {
      const [, type = "", schema = ""] = match;
      if (!typeOf.has(schema)) typeOf.set(schema, type);
    }
    // A recursive schema has its type written by hand.
    for (const [, type = ""] of text.matchAll(/^export (?:type|interface) (\w+)Dto\b/gm)) {
      if (!typeOf.has(`${type}Schema`)) typeOf.set(`${type}Schema`, `${type}Dto`);
    }
  }
  return { moduleOf, typeOf, files };
}

function moduleName(path: string): string {
  const name = basename(path, ".ts");
  return (name === "index" ? basename(dirname(path)) : name).replaceAll("-", "_");
}
