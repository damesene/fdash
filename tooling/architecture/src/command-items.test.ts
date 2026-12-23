import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { COMMAND_ITEM_FILES, commandItemViolations } from "./command-items.ts";
import { repoPath } from "./repo-path.ts";

/** Modules show commands through commandItem (m6-change-amplification B3). */

const repo = fileURLToPath(new URL("../../../", import.meta.url));

function walk(dir: string): string[] {
  return readdirSync(join(repo, dir)).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(join(repo, path)).isDirectory()) return walk(path);
    return /\.tsx?$/.test(name) ? [repoPath(repo, join(repo, path))] : [];
  });
}

describe("module command items", () => {
  it("come from commandItem, not from the command state read by hand", () => {
    const files = walk("apps/web/src/modules");
    for (const file of COMMAND_ITEM_FILES) expect(files).toContain(file);
    expect(
      files.flatMap((file) => commandItemViolations(file, readFileSync(join(repo, file), "utf8"))),
    ).toEqual([]);
  });

  it("fails on a hand-built item and on reading the command state", () => {
    const source = [
      "const { t, commandState, run } = runtime.host;",
      "const state = host.commandState(item.commandId, target);",
      "const item = { id, label, icon: state.icon, disabled: !state.enabled };",
      "const fine = commandItem(host, id, { label });",
    ].join("\n");
    expect(commandItemViolations("apps/web/src/modules/bookmarks/hotlist-menu.tsx", source)).toEqual([
      "apps/web/src/modules/bookmarks/hotlist-menu.tsx:1: reads the command state itself; use commandItem or commandChoiceAction",
      "apps/web/src/modules/bookmarks/hotlist-menu.tsx:2: reads the command state itself; use commandItem or commandChoiceAction",
      "apps/web/src/modules/bookmarks/hotlist-menu.tsx:3: builds a command item by hand; use commandItem or commandChoiceAction",
    ]);
    // The helpers, the host's implementation and tests may.
    for (const file of [...COMMAND_ITEM_FILES, "apps/web/src/modules/retry/retry-runtime.test.ts"]) {
      expect(commandItemViolations(file, source)).toEqual([]);
    }
  });
});
