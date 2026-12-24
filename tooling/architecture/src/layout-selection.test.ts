import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  compositionImportViolations,
  DIALOG_ALLOW_LIST,
  directDialogViolations,
  INPUT_ALLOW_LIST,
  inputReadViolations,
  LAYOUT_ALLOW_LIST,
  layoutReadViolations,
} from "./layout-selection.ts";
import { readSources } from "./read-sources.ts";
import { repoPath } from "./repo-path.ts";

/** One layout selection point, no rendering branches on layout or input (AGENTS.md "Layout and input"). */

const repo = fileURLToPath(new URL("../../../", import.meta.url));

function walk(dir: string): string[] {
  return readdirSync(join(repo, dir)).flatMap((name) => {
    if (name === "node_modules" || name === "dist" || name === "test-support") return [];
    const path = join(dir, name);
    if (statSync(join(repo, path)).isDirectory()) return walk(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [repoPath(repo, join(repo, path))] : [];
  });
}

const read = (file: string) => readFileSync(join(repo, file), "utf8");
/** The UI's code; the i18n dictionaries hold texts, whose keys may name a layout setting. */
const files = [...walk("apps/web/src"), ...walk("packages/ui-kit/src")].filter(
  (file) => !file.startsWith("apps/web/src/i18n/"),
);
/** The input is decided in web-core: its code is checked for the input rule as well. */
const inputFiles = [...files, ...walk("packages/web-core/src")];
const appFiles = files.filter((file) => file.startsWith("apps/web/src/"));

describe("the layout", () => {
  it("is read only at the selection point and where it is decided", async () => {
    expect(files).toContain("apps/web/src/ui/layouts/dual/dual-layout.tsx");
    expect(
      (await readSources(files)).flatMap(({ file, source }) => layoutReadViolations(file, source)),
    ).toEqual([]);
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
  it("are imported only by the selection point, and never borrow from each other", async () => {
    expect(
      (await readSources(files)).flatMap(({ file, source }) => compositionImportViolations(file, source)),
    ).toEqual([]);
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
  it("is read in JavaScript only where elements or numbers differ, not styles", async () => {
    expect(inputFiles).toContain("packages/ui-kit/src/modal.tsx");
    expect(inputFiles).toContain("packages/web-core/src/plugins/viewers.ts");
    expect(
      (await readSources(inputFiles)).flatMap(({ file, source }) => inputReadViolations(file, source)),
    ).toEqual([]);
  });

  it("allow-lists only files that exist, each with a reason", () => {
    for (const [file, reason] of Object.entries(INPUT_ALLOW_LIST)) {
      expect(inputFiles, file).toContain(file);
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
      `switch (mode) { case "coarse": break; }`,
    ].join("\n");
    expect(inputReadViolations("apps/web/src/ui/x.tsx", source)).toEqual([
      'apps/web/src/ui/x.tsx:1: compares with "coarse"',
      'apps/web/src/ui/x.tsx:1: reads "useInputDensity"',
      'apps/web/src/ui/x.tsx:2: compares with "fine"',
      'apps/web/src/ui/x.tsx:3: reads "coarsePointer"',
      'apps/web/src/ui/x.tsx:5: switches on "coarse"',
    ]);
  });

  it("fails on spelling out an input name instead of using InputMode or its decision", () => {
    const source = [
      `interface Props { readonly input: "fine" | "coarse" }`,
      `const input = context.input ?? "fine";`,
      `export { decideInput } from "./layout-policy.ts";`,
      `import { decideInput } from "./layout-policy.ts";`,
    ].join("\n");
    expect(inputReadViolations("packages/web-core/src/x.ts", source)).toEqual([
      'packages/web-core/src/x.ts:1: names "fine"',
      'packages/web-core/src/x.ts:1: names "coarse"',
      'packages/web-core/src/x.ts:2: names "fine"',
      'packages/web-core/src/x.ts:4: reads "decideInput"',
    ]);
  });
});

describe("modal views in the app", () => {
  it("are Modal, which picks a sheet or a dialog by the input, outside the allow-list", async () => {
    expect(appFiles).toContain("apps/web/src/ui/settings-dialog.tsx");
    expect(
      (await readSources(appFiles)).flatMap(({ file, source }) => directDialogViolations(file, source)),
    ).toEqual([]);
  });

  it("allow-lists only files that use Dialog or Sheet directly, each with a reason", () => {
    for (const [file, reason] of Object.entries(DIALOG_ALLOW_LIST)) {
      expect(appFiles, file).toContain(file);
      expect(reason).toMatch(/\S/);
      expect(directDialogViolations(file, read(file), {}), `${file} needs no entry`).not.toEqual([]);
    }
  });

  it("fails on importing Dialog or Sheet from ui-kit", () => {
    const source = [
      `import { Button, Dialog } from "@fdash-app/ui-kit";`,
      `import { Sheet as Bottom } from "@fdash-app/ui-kit";`,
      `import { Modal, type DialogSlots } from "@fdash-app/ui-kit";`,
      `import { Dialog } from "./local-dialog.tsx";`,
    ].join("\n");
    expect(directDialogViolations("apps/web/src/ui/x.tsx", source)).toEqual([
      "apps/web/src/ui/x.tsx:1: imports Dialog from @fdash-app/ui-kit; use Modal",
      "apps/web/src/ui/x.tsx:2: imports Sheet from @fdash-app/ui-kit; use Modal",
    ]);
    expect(
      directDialogViolations("apps/web/src/ui/x.tsx", source, { "apps/web/src/ui/x.tsx": "test" }),
    ).toEqual([]);
  });
});
