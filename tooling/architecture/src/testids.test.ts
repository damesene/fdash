import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readSources } from "./read-sources.ts";

/**
 * `data-testid` values are part of the UI contract (docs/testing.md): every value used in code is
 * documented, and every value documented as "in use" exists in code.
 */

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const SOURCE_DIRS = ["apps/web/src", "packages/ui-kit/src", "e2e"];
const USAGE = /data-testid=(?:"([^"]+)"|\{"([^"]+)"\})|getByTestId\(\s*"([^"]+)"/g;

function files(dir: string): string[] {
  return readdirSync(join(repo, dir)).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(join(repo, path)).isDirectory()) return files(path);
    return /\.(ts|tsx)$/.test(name) && !name.endsWith(".test.ts") ? [path] : [];
  });
}

async function usedInCode(): Promise<Set<string>> {
  const used = new Set<string>();
  for (const { source } of await readSources(SOURCE_DIRS.flatMap(files))) {
    for (const match of source.matchAll(USAGE)) used.add(match[1] ?? match[2] ?? match[3] ?? "");
  }
  return used;
}

function documented(doc = readFileSync(join(repo, "docs/testing.md"), "utf8")): Map<string, string> {
  const rows = new Map<string, string>();
  for (const match of doc.matchAll(
    /^\|\s*`([a-z0-9-]+)`\s*\|.*\|\s*(in use|planned[^|]*?|dropped[^|]*?)\s*\|$/gm,
  )) {
    const status = match[2] ?? "";
    rows.set(
      match[1] ?? "",
      status.startsWith("in use") ? "in use" : status.startsWith("dropped") ? "dropped" : "planned",
    );
  }
  return rows;
}

describe("data-testid registry", () => {
  it("documents every data-testid used in code as in use", async () => {
    const docs = documented();
    for (const id of await usedInCode()) {
      expect(docs.get(id), `data-testid "${id}" is missing in docs/testing.md or not marked in use`).toBe(
        "in use",
      );
    }
  });

  it("lists in use only data-testids that exist in code", async () => {
    const used = await usedInCode();
    for (const [id, status] of documented()) {
      if (status === "in use")
        expect(used.has(id), `"${id}" is documented as in use but not found in code`).toBe(true);
    }
  });

  it("uses kebab-case names", async () => {
    for (const id of [...(await usedInCode()), ...documented().keys()])
      expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  it("reads the registry table", () => {
    expect(documented().get("jobs-drawer")).toBe("dropped");
    expect(documented().get("file-row")).toBe("dropped");
    expect(documented().get("row-icon")).toBe("in use");
    const sample =
      "| `some-part` | A part | No name | planned (M9) |\n| `old-part` | Gone | - | dropped (M1) |";
    expect([...documented(sample)]).toEqual([
      ["some-part", "planned"],
      ["old-part", "dropped"],
    ]);
  });

  it("never uses a dropped data-testid in code", async () => {
    const used = await usedInCode();
    for (const [id, status] of documented()) {
      if (status === "dropped")
        expect(used.has(id), `"${id}" is documented as dropped but used in code`).toBe(false);
    }
  });
});
