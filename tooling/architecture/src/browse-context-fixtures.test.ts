import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  browseContextFixtureViolations,
  FAKE_BROWSE_CONTEXT_FILE,
  isTestFile,
} from "./browse-context-fixtures.ts";
import { readSources } from "./read-sources.ts";
import { repoPath } from "./repo-path.ts";

/** Tests build a BrowseContext only through fakeBrowseContext (m6-change-amplification A4). */

const repo = fileURLToPath(new URL("../../../", import.meta.url));

function walk(dir: string): string[] {
  return readdirSync(join(repo, dir)).flatMap((name) => {
    if (name === "node_modules" || name === "dist") return [];
    const path = join(dir, name);
    if (statSync(join(repo, path)).isDirectory()) return walk(path);
    return /\.tsx?$/.test(name) ? [repoPath(repo, join(repo, path))] : [];
  });
}

const roots = [
  ...readdirSync(join(repo, "packages")).map((name) => `packages/${name}/src`),
  ...readdirSync(join(repo, "apps")).map((name) => `apps/${name}/src`),
  "plugins",
  "e2e",
];
const files = roots.flatMap(walk).filter(isTestFile);

describe("BrowseContext fixtures", () => {
  it("are built only by fakeBrowseContext", async () => {
    expect(files).toContain(FAKE_BROWSE_CONTEXT_FILE);
    expect(
      (await readSources(files)).flatMap(({ file, source }) => browseContextFixtureViolations(file, source)),
    ).toEqual([]);
  });

  it("fails on a test that builds the context by hand, not on overrides or narrower contexts", () => {
    const source = [
      'import { fakeBrowseContext } from "@fdash-app/web-core/testing";',
      "const handBuilt = {",
      "  workspace,",
      "  rowsOf: () => [],",
      "  pageSize: 10,",
      "};",
      "const extended = { ...base, isWritable: () => true, rowsOf, pageSize };",
      "const faked = fakeBrowseContext({ rowsOf: () => [], pageSize: 3 });",
      "const narrower = { workspace, dispatch, rowsOf: () => [] };",
    ].join("\n");
    expect(browseContextFixtureViolations("packages/web-core/src/commands/x.test.ts", source)).toEqual([
      "packages/web-core/src/commands/x.test.ts:2: builds a BrowseContext by hand; use fakeBrowseContext from @fdash-app/web-core/testing",
      "packages/web-core/src/commands/x.test.ts:7: builds a BrowseContext by hand; use fakeBrowseContext from @fdash-app/web-core/testing",
    ]);
    expect(browseContextFixtureViolations("apps/web/src/test-support/fake.tsx", source)).toHaveLength(2);
    // Production code builds the real context; the builder itself is the one allowed place.
    expect(
      browseContextFixtureViolations("apps/web/src/features/shell/use-shell-context.ts", source),
    ).toEqual([]);
    expect(browseContextFixtureViolations(FAKE_BROWSE_CONTEXT_FILE, source)).toEqual([]);
  });
});
