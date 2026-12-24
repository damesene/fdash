import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const SPEC = "rust/vectors/name-filter.json";

/** Every copy of the list as a module, under `packages/` and `apps/` sources. */
function copies(): string[] {
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(join(repo, dir), { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory() && entry.name !== "node_modules" && entry.name !== "dist") walk(path);
      else if (entry.name === "name-filter.vectors.ts") found.push(path);
    }
  };
  for (const top of ["packages", "apps"]) walk(top);
  return found;
}

/**
 * The server filters listings by name with the same rule as the browser's type-to-filter module,
 * without the two sharing code. Their specification is one list, `[display name, query, matches]`: the
 * Rust core reads the list itself, and every module with a copy of it must equal it. (Without the
 * filter module there may be no copy, and nothing to compare.)
 */
describe("the name filter's shared specification", () => {
  it("is the same list for the core and wherever it is copied", async () => {
    const spec: unknown = JSON.parse(readFileSync(join(repo, SPEC), "utf8"));
    expect(spec).not.toHaveLength(0);
    for (const copy of copies()) {
      const module = (await import(pathToFileURL(join(repo, copy)).href)) as Record<string, unknown>;
      expect(module["NAME_FILTER_VECTORS"], copy).toEqual(spec);
    }
  });
});
