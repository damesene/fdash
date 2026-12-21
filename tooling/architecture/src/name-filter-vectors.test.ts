import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const SPEC = "packages/domain/src/name-filter.vectors.ts";

/** Every copy of the vectors file outside the domain, under `packages/` and `apps/` sources. */
function copies(): string[] {
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(join(repo, dir), { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory() && entry.name !== "node_modules" && entry.name !== "dist") walk(path);
      else if (entry.name === "name-filter.vectors.ts" && path !== SPEC) found.push(path);
    }
  };
  for (const top of ["packages", "apps"]) walk(top);
  return found;
}

/**
 * The server (`domain`) filters listings by name with the same rule as the browser's type-to-filter
 * module, without the two sharing code (web-core imports no domain). Their specification is one list
 * of test vectors: each side's tests run their own copy, and every copy must equal the server's.
 * (Without the filter module there is no copy, and nothing to compare.)
 */
describe("the name filter's shared specification", () => {
  it("is the same vectors file on the server and wherever it is copied", () => {
    const spec = readFileSync(join(repo, SPEC), "utf8");
    for (const copy of copies()) expect(readFileSync(join(repo, copy), "utf8"), copy).toBe(spec);
  });
});
