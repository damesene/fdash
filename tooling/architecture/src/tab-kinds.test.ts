import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readSources } from "./read-sources.ts";
import { repoPath } from "./repo-path.ts";
import { tabKindViolations } from "./tab-kinds.ts";

/** Nothing outside `tab-kinds/` branches on what kind a tab is (ADR-0038 section 5). */

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const sources = ["packages/web-core/src", "apps/web/src"].flatMap((root) =>
  readdirSync(join(repo, root), { recursive: true, encoding: "utf8" })
    .filter((name) => /\.tsx?$/.test(name))
    .map((name) => repoPath(repo, join(repo, root, name))),
);

describe("tab kinds", () => {
  it("are compared only in their own folders", async () => {
    expect(sources).toContain("packages/web-core/src/tab-kinds/registry.ts");
    expect(
      (await readSources(sources)).flatMap(({ file, source }) => tabKindViolations(file, source)),
    ).toEqual([]);
  });

  it("fail the check when code branches on one, not on other kinds", () => {
    const source = [
      'const a = tab.kind === "viewer";',
      'if ("folder" !== activeTab(workspace).kind) stop();',
      'switch (findTab(workspace, id)?.kind) { case "folder": break; }',
      "const b = TITLES[tab.kind];",
      "const { kind } = tab;",
      'const fine = [target.kind === "tab", row.kind === "file", { kind: tab.kind }, kindOf(tab)];',
    ].join("\n");
    const file = "apps/web/src/ui/x.tsx";
    expect(tabKindViolations(file, source).map((violation) => violation.split(": ")[0])).toEqual(
      [1, 2, 3, 4, 5].map((line) => `${file}:${line}`),
    );
    expect(tabKindViolations("packages/web-core/src/workspace/workspace.ts", source)).toHaveLength(5);
    expect(tabKindViolations("packages/web-core/src/tab-kinds/viewer/x.ts", source)).toEqual([]);
    expect(tabKindViolations("apps/web/src/ui/x.test.tsx", source)).toEqual([]);
  });
});
