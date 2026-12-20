import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  compositionImportViolations,
  INPUT_ALLOW_LIST,
  inputReadViolations,
  LAYOUT_ALLOW_LIST,
  layoutReadViolations,
} from "./layout-selection.ts";

/** One layout selection point, no rendering branches on layout or input (AGENTS.md "Layout and input"). */

const repo = fileURLToPath(new URL("../../../", import.meta.url));

function walk(dir: string): string[] {
  return readdirSync(join(repo, dir)).flatMap((name) => {
    if (name === "node_modules" || name === "dist" || name === "test-support") return [];
    const path = join(dir, name);
    if (statSync(join(repo, path)).isDirectory()) return walk(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [relative(repo, join(repo, path))] : [];
  });
}

const read = (file: string) => readFileSync(join(repo, file), "utf8");
/** The UI's code; the i18n dictionaries hold texts, whose keys may name a layout setting. */
const files = [...walk("apps/web/src"), ...walk("packages/ui-kit/src")].filter(
  (file) => !file.startsWith("apps/web/src/i18n/"),
);

describe("the layout", () => {
  it("is read only at the selection point and where it is decided", () => {
    expect(files).toContain("apps/web/src/ui/layouts/dual/dual-layout.tsx");
    expect(files.flatMap((file) => layoutReadViolations(file, read(file)))).toEqual([]);
  });

  it("allow-lists only files that exist, each with a reason", () => {
    for (const [file, reason] of Object.entries(LAYOUT_ALLOW_LIST)) {
      expect(files, file).toContain(file);
      expect(reason).toMatch(/\S/);
    }
  });

  it("allow-lists only files that would break the rule without their entry (M4-9)", () => {
    for (const file of Object.keys(LAYOUT_ALLOW_LIST)) {
      expect(layoutReadViolations(file, read(file), {}), `${file} needs no entry`).not.toEqual([]);
    }
  });

  it("fails on reading the layout, comparing with a layout name or a layout prop", () => {
    const source = [
      `const a = shape.layout === "single" ? <Phone /> : <Desktop />;`,
      `if (mode !== "dual") return null;`,
      `const b = <AppHeader layout={layout} />;`,
      `interface Props { readonly layout: Layout }`,
      `switch (kind) { case "single": break; }`,
      `const c = useLayout(store, platform);`,
      `const d = "single dual"; // a text, not a comparison`,
    ].join("\n");
    expect(layoutReadViolations("apps/web/src/ui/x.tsx", source)).toEqual([
      'apps/web/src/ui/x.tsx:1: compares with "single"',
      'apps/web/src/ui/x.tsx:1: reads "layout"',
      'apps/web/src/ui/x.tsx:2: compares with "dual"',
      'apps/web/src/ui/x.tsx:3: reads "layout"',
      'apps/web/src/ui/x.tsx:3: reads "layout"',
      'apps/web/src/ui/x.tsx:4: reads "layout"',
      'apps/web/src/ui/x.tsx:5: switches on "single"',
      'apps/web/src/ui/x.tsx:6: reads "useLayout"',
    ]);
  });

  it("allows an allow-listed file", () => {
    const source = `const C = layout === undefined ? null : LAYOUTS[layout];`;
    expect(layoutReadViolations("apps/web/src/ui/x.tsx", source)).toHaveLength(3);
    expect(
      layoutReadViolations("apps/web/src/ui/x.tsx", source, { "apps/web/src/ui/x.tsx": "test" }),
    ).toEqual([]);
  });
});

describe("the layout compositions", () => {
  it("are imported only by the selection point, and never borrow from each other", () => {
    expect(files.flatMap((file) => compositionImportViolations(file, read(file)))).toEqual([]);
  });

  it("fails on importing a composition or its parts from elsewhere", () => {
    const shell = [
      `import { DualLayout } from "./layouts/dual/dual-layout.tsx";`,
      `import { ShellFrame } from "./layouts/shell-frame.tsx";`,
    ].join("\n");
    expect(compositionImportViolations("apps/web/src/ui/app-shell.tsx", shell)).toEqual([
      "apps/web/src/ui/app-shell.tsx:1: imports apps/web/src/ui/layouts/dual/dual-layout.tsx from outside its layout",
    ]);
    const single = [
      `import { Panel } from "../dual/panel.tsx";`,
      `import { ShellFrame } from "../shell-frame.tsx";`,
      `import { Pager } from "./pager.tsx";`,
    ].join("\n");
    expect(compositionImportViolations("apps/web/src/ui/layouts/single/single-layout.tsx", single)).toEqual([
      "apps/web/src/ui/layouts/single/single-layout.tsx:1: imports apps/web/src/ui/layouts/dual/panel.tsx from outside its layout",
    ]);
    expect(compositionImportViolations("apps/web/src/ui/layouts/layouts.ts", shell)).toEqual([]);
  });
});

describe("the input type", () => {
  it("is read in JavaScript only where elements or numbers differ, not styles", () => {
    expect(files).toContain("packages/ui-kit/src/modal.tsx");
    expect(files.flatMap((file) => inputReadViolations(file, read(file)))).toEqual([]);
  });

  it("allow-lists only files that exist, each with a reason", () => {
    for (const [file, reason] of Object.entries(INPUT_ALLOW_LIST)) {
      expect(files, file).toContain(file);
      expect(reason).toMatch(/\S/);
    }
  });

  it("allow-lists only files that would break the rule without their entry (M4-9)", () => {
    for (const file of Object.keys(INPUT_ALLOW_LIST)) {
      expect(inputReadViolations(file, read(file), {}), `${file} needs no entry`).not.toEqual([]);
    }
  });

  it("fails on reading the input type or comparing with an input name", () => {
    const source = [
      `const coarse = useInputDensity() === "coarse";`,
      `const size = props.input !== "fine" ? 44 : 24;`,
      `const touch = platform.coarsePointer();`,
      `const e = <input type="text" />;`,
    ].join("\n");
    expect(inputReadViolations("apps/web/src/ui/x.tsx", source)).toEqual([
      'apps/web/src/ui/x.tsx:1: compares with "coarse"',
      'apps/web/src/ui/x.tsx:1: reads "useInputDensity"',
      'apps/web/src/ui/x.tsx:2: compares with "fine"',
      'apps/web/src/ui/x.tsx:3: reads "coarsePointer"',
    ]);
  });
});
