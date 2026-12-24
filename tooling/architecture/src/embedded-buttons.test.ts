import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  embeddedButtonViolations,
  FOCUSABLE_EMBEDDED_HOSTS,
  focusableEmbeddedViolations,
  HIT_AREA_FILES,
  OTHER_X_BUTTONS,
} from "./embedded-buttons.ts";
import { readSources } from "./read-sources.ts";
import { repoPath } from "./repo-path.ts";

const repo = fileURLToPath(new URL("../../../", import.meta.url));

function walk(dir: string): string[] {
  return readdirSync(join(repo, dir)).flatMap((name) => {
    if (name === "node_modules" || name === "dist") return [];
    const path = join(dir, name);
    if (statSync(join(repo, path)).isDirectory()) return walk(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [repoPath(repo, join(repo, path))] : [];
  });
}

const read = (file: string) => readFileSync(join(repo, file), "utf8");

describe("embedded icon buttons", () => {
  const files = ["packages/ui-kit/src", "apps/web/src"].flatMap(walk);

  it("are drawn and sized only by the ui-kit EmbeddedButton and the allowed files", async () => {
    for (const file of HIT_AREA_FILES) expect(files).toContain(file);
    expect(
      (await readSources(files)).flatMap(({ file, source }) => embeddedButtonViolations(file, source)),
    ).toEqual([]);
  });

  it("allows only files that exist and still draw an X", () => {
    for (const file of Object.keys(OTHER_X_BUTTONS)) {
      expect(files).toContain(file);
      expect(read(file)).toMatch(/<Icon\s+name="(?:dismiss|discard|remove)"/);
    }
  });

  it("fails on an X icon or a hit area drawn elsewhere", () => {
    const source = [
      "const a = 1;",
      'const x = <Button><Icon name="dismiss" /></Button>;',
      'const y = <Button className="after:w-(--fd-hit-area) after:right-0"><Icon name="start" /></Button>;',
      'const z = <span className="after:invisible after:h-0 after:content-[attr(data-title)]" />;',
    ].join("\n");
    expect(embeddedButtonViolations("apps/web/src/ui/chip.tsx", source)).toEqual([
      "apps/web/src/ui/chip.tsx:2: an X icon outside EmbeddedButton",
      "apps/web/src/ui/chip.tsx:3: a hand-rolled hit area (after:w-(--fd-hit-area) outside EmbeddedButton",
      "apps/web/src/ui/chip.tsx:3: a hand-rolled hit area (after:right-) outside EmbeddedButton",
    ]);
    expect(embeddedButtonViolations("packages/ui-kit/src/embedded-button.tsx", source)).toEqual([]);
  });

  it("are tab stops only in a jobs list row, the list's roving composite (m6-accessibility item 1)", async () => {
    for (const file of Object.keys(FOCUSABLE_EMBEDDED_HOSTS)) expect(read(file)).toMatch(/focusable=\{/);
    expect(
      (await readSources(files)).flatMap(({ file, source }) => focusableEmbeddedViolations(file, source)),
    ).toEqual([]);
    expect(read("packages/ui-kit/src/embedded-button.tsx")).toMatch(/tabIndex=\{focusable \? 0 : -1\}/);
  });

  it("fails on a focusable embedded button in another host", () => {
    const source = [
      "const a = 1;",
      '<EmbeddedButton icon="dismiss"\n  label="Close" focusable onClick={close} />',
    ].join("\n");
    expect(focusableEmbeddedViolations("packages/ui-kit/src/tab-strip-tab.tsx", source)).toEqual([
      "packages/ui-kit/src/tab-strip-tab.tsx:2: a focusable EmbeddedButton outside a roving row",
    ]);
    expect(focusableEmbeddedViolations("packages/ui-kit/src/job-tile.tsx", source)).toEqual([]);
  });
});
