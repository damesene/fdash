import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readSources } from "./read-sources.ts";
import { repoPath } from "./repo-path.ts";
import { tabKindViolations } from "./tab-kinds.ts";

/** Nothing outside `tab-kinds/` reads what kind a tab is or what the kind keeps in it (ADR-0038). */

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const sources = ["packages/web-core/src", "apps/web/src"].flatMap((root) =>
  readdirSync(join(repo, root), { recursive: true, encoding: "utf8" })
    .filter((name) => /\.tsx?$/.test(name))
    .map((name) => repoPath(repo, join(repo, root, name))),
);

describe("tab kinds", () => {
  it("are known only in their own folders", async () => {
    expect(sources).toContain("packages/web-core/src/tab-kinds/registry.ts");
    expect(
      (await readSources(sources)).flatMap(({ file, source }) => tabKindViolations(file, source)),
    ).toEqual([]);
  });

  it("fail the check however code reads them, not when it asks the tab", () => {
    const reads = [
      'const a = tab.kindId === "viewer";',
      "const b = props.tab.kindId;",
      "const c = tabs.filter((t) => LISTS.has(t.kindId));",
      "const d = tabs.map(({ kindId }) => kindId);",
      "const { kindData: folder } = props.shown;",
      'switch (findTab(workspace, id)?.kindId) { case "folder": break; }',
      "const e = workspace.panels[0].tabs[0]!.kindData;",
      'const f = tab["kindId"];',
    ];
    const fine = 'const fine = [target.kind === "tab", query.data, folderOf(tab), { ...tab, locked: true }];';
    const source = [...reads, fine].join("\n");
    const file = "apps/web/src/ui/x.tsx";
    expect(tabKindViolations(file, source).map((violation) => violation.split(": ")[0])).toEqual(
      reads.map((_read, index) => `${file}:${index + 1}`),
    );
    expect(tabKindViolations("packages/web-core/src/workspace/workspace.ts", source)).toHaveLength(8);
    expect(tabKindViolations("packages/web-core/src/tab-kinds/viewer/x.ts", source)).toEqual([]);
    expect(tabKindViolations("apps/web/src/ui/x.test.tsx", source)).toEqual([]);
  });
});
