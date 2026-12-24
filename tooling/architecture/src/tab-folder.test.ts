import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readSources } from "./read-sources.ts";
import { repoPath } from "./repo-path.ts";
import { tabFolderViolations } from "./tab-folder.ts";

/** A tab's folder is read through folderOf (m6-change-amplification B4, ADR-0038). */

const repo = fileURLToPath(new URL("../../../", import.meta.url));

function walk(dir: string): string[] {
  return readdirSync(join(repo, dir)).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(join(repo, path)).isDirectory()) return walk(path);
    return /\.tsx?$/.test(name) ? [repoPath(repo, join(repo, path))] : [];
  });
}

describe("tab folders", () => {
  it("are read only through folderOf outside the workspace model", async () => {
    const files = [...walk("packages/web-core/src"), ...walk("apps/web/src")];
    expect(files).toContain("packages/web-core/src/workspace/workspace-state.ts");
    expect(
      (await readSources(files)).flatMap(({ file, source }) => tabFolderViolations(file, source)),
    ).toEqual([]);
  });

  it("fails on a tab's location read directly, not on other locations, the model or tests", () => {
    const source = [
      "const a = tab.location;",
      "const b = activeTab(context.workspace, panel).location;",
      "const c = findTab(workspace, id)?.location ?? null;",
      "const d = workspace.panels[0].tabs[0]?.location;",
      "const e = previousTab!.location;",
      "const fine = [crumb.location, parent?.location, window.location, filter.location, folderOf(tab)];",
    ].join("\n");
    const file = "packages/web-core/src/commands/x.ts";
    expect(tabFolderViolations(file, source).map((violation) => violation.split(": ")[0])).toEqual(
      [1, 2, 3, 4, 5].map((line) => `${file}:${line}`),
    );
    expect(tabFolderViolations("apps/web/src/ui/x.tsx", source)).toHaveLength(5);
    expect(tabFolderViolations("packages/web-core/src/workspace/workspace.ts", source)).toEqual([]);
    expect(tabFolderViolations("packages/web-core/src/commands/x.test.ts", source)).toEqual([]);
  });
});
