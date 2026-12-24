import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readSources } from "./read-sources.ts";
import { repoPath } from "./repo-path.ts";
import {
  FOCUS_RING_FILE,
  focusRingViolations,
  hardCodedStyleViolations,
  inlineStyleViolations,
  opacityViolations,
  reducedMotionViolations,
  strayCssFiles,
  THEME_CSS,
  themeCssViolations,
} from "./styling.ts";

/** Styling rules (AGENTS.md "Styling"), checked on the repository and proven on violations. */

const repo = fileURLToPath(new URL("../../../", import.meta.url));

function walk(dir: string, accept: (name: string) => boolean): string[] {
  return readdirSync(join(repo, dir)).flatMap((name) => {
    if (name === "node_modules" || name === "dist") return [];
    const path = join(dir, name);
    if (statSync(join(repo, path)).isDirectory()) return walk(path, accept);
    return accept(name) ? [repoPath(repo, join(repo, path))] : [];
  });
}

const read = (file: string) => readFileSync(join(repo, file), "utf8");
const sources = (dirs: readonly string[], pattern: RegExp) =>
  dirs.flatMap((dir) => walk(dir, (name) => pattern.test(name) && !/\.test\.tsx?$/.test(name)));

describe("style files", () => {
  it("has no .css file but the ui-kit theme", () => {
    const css = ["apps", "packages", "plugins"].flatMap((dir) => walk(dir, (name) => name.endsWith(".css")));
    expect(css).toContain(THEME_CSS);
    expect(strayCssFiles(css)).toEqual([]);
  });

  it("fails on another style file", () => {
    expect(strayCssFiles([THEME_CSS, "apps/web/src/panel.css", "packages/ui-kit/src/button.css"])).toEqual([
      "apps/web/src/panel.css",
      "packages/ui-kit/src/button.css",
    ]);
  });
});

describe("theme.css", () => {
  it("holds only imports, tokens and the page base", () => {
    expect(themeCssViolations(read(THEME_CSS))).toEqual([]);
  });

  it("fails on class selectors, other selectors and other at-rules", () => {
    expect(
      themeCssViolations(`
        @import "tailwindcss";
        @layer base { html, body { margin: 0; } [data-input="coarse"] { --fd-hit-area: 44px; } }
        .fd-row { color: red; }
        html .button, #root { color: red; }
        main > div { padding: 0; }
        @layer components { button { border: 0; } }
        @utility hit { padding: 0; }
        @apply p-2;
      `),
    ).toEqual([
      "class selector: .fd-row",
      "class selector: html .button",
      "selector not allowed: main > div",
      "at-rule not allowed: @layer components",
      "selector not allowed: button",
      "at-rule not allowed: @utility hit",
      "at-rule not allowed: @apply p-2",
    ]);
  });
});

describe("inline styles", () => {
  it("set only custom properties, also in the virtualised list", async () => {
    const files = sources(["apps", "packages", "plugins"], /\.tsx?$/);
    expect(files).toContain("packages/ui-kit/src/file-list.tsx");
    expect(
      (await readSources(files)).flatMap(({ file, source }) => inlineStyleViolations(file, source)),
    ).toEqual([]);
  });

  it("fails on CSS properties and non-literal styles, and allows custom properties", () => {
    const source = [
      `const a = <div style={{ "--pull": "3px", "--offset": x }} />;`,
      `const b = <div style={{ height: 4, "--x": 1 }} />;`,
      `const c = <div style={styles} />;`,
      `const d = <div style={{ ...rest }} />;`,
    ].join("\n");
    expect(inlineStyleViolations("apps/web/src/x.tsx", source)).toEqual([
      'apps/web/src/x.tsx:2: inline style "height"',
      "apps/web/src/x.tsx:3: style must be an object literal of custom properties",
      'apps/web/src/x.tsx:4: inline style "...rest"',
    ]);
  });

  it("fails on style writes in code that are not custom properties (M4-8)", () => {
    const source = [
      `element.style.scrollSnapType = "none";`,
      `element.style["height"] = "4px";`,
      `element.style.setProperty("color", "red");`,
      `element.style.setProperty("--offset", "3px");`,
      `element.dataset.gliding = "";`,
      `element.style.setProperty(\`--fd-\${token}\`, value);`,
      `element.style.setProperty(\`\${name}\`, value);`,
      "element.style.setProperty(name, value);",
    ].join("\n");
    expect(inlineStyleViolations("apps/web/src/x.tsx", source)).toEqual([
      'apps/web/src/x.tsx:1: inline style "scrollSnapType"',
      'apps/web/src/x.tsx:2: inline style "height"',
      'apps/web/src/x.tsx:3: inline style "color"',
      'apps/web/src/x.tsx:7: inline style "?"',
      'apps/web/src/x.tsx:8: inline style "?"',
    ]);
  });

  it("allows an allow-listed file only its listed properties, and no file anything by default", () => {
    const source = `const a = <div style={{ top: 0, height: 4, color: "red" }} />;`;
    const allowList = { "packages/ui-kit/src/x.tsx": { properties: ["top", "height"], reason: "test" } };
    expect(inlineStyleViolations("packages/ui-kit/src/x.tsx", source, allowList)).toEqual([
      'packages/ui-kit/src/x.tsx:1: inline style "color"',
    ]);
    expect(inlineStyleViolations("packages/ui-kit/src/file-list.tsx", source)).toHaveLength(3);
  });
});

describe("hard-coded colours and sizes", () => {
  it("never appear in Tailwind arbitrary values of the UI", async () => {
    const files = sources(["apps/web/src", "packages/ui-kit/src"], /\.tsx?$/);
    expect(
      (await readSources(files)).flatMap(({ file, source }) => hardCodedStyleViolations(file, source)),
    ).toEqual([]);
  });

  it("fails on pixel, rem and em sizes and colour literals, and allows token expressions", () => {
    const source = [
      `const a = <div className="h-[13px] p-2" />;`,
      // `$\{` keeps the placeholder in the probe source instead of evaluating it here.
      `const b = cn(\`text-[#c62828] $\{x}\`, 'bg-[rgb(0_0_0)]');`,
      `const c = <div className="h-[max(100%,var(--fd-hit-area))] w-(--fd-dialog-width) py-line-pad" />;`,
      `const d = { danger: "border-[hsl(0,50%,50%)]" };`,
      `const e = <div className="w-[min(32rem,calc(100vw-1rem))] fine:py-[0.3rem] size-[1em] grid-cols-[1fr_4rem]" />;`,
    ].join("\n");
    expect(hardCodedStyleViolations("x.tsx", source)).toEqual([
      "x.tsx:1: [13px] (use a token)",
      "x.tsx:2: [#c62828] (use a token)",
      "x.tsx:2: [rgb(0_0_0)] (use a token)",
      "x.tsx:4: [hsl(0,50%,50%)] (use a token)",
      "x.tsx:5: [min(32rem,calc(100vw-1rem))] (use a token)",
      "x.tsx:5: [0.3rem] (use a token)",
      "x.tsx:5: [1em] (use a token)",
      "x.tsx:5: [1fr_4rem] (use a token)",
    ]);
  });
});

describe("focus rings (m6-accessibility item 2)", () => {
  it("come from FOCUS_RING in every ui-kit control", async () => {
    const files = sources(["packages/ui-kit/src"], /\.tsx?$/);
    expect(files).toContain(FOCUS_RING_FILE);
    expect(files).toContain("packages/ui-kit/src/button.tsx");
    expect(
      (await readSources(files)).flatMap(({ file, source }) => focusRingViolations(file, source)),
    ).toEqual([]);
  });

  it("fails on outline-none without the ring and on a ring written by hand", () => {
    const source = [
      `const a = <button className="outline-none p-2" />;`,
      `const b = cn("rounded-sm", "focus-visible:ring-2 focus-visible:ring-accent");`,
      `const c = cn(FOCUS_RING, "hover:bg-hover-bg outline-hidden");`,
      `const d = "coarse:focus-visible:ring-inset";`,
    ].join("\n");
    expect(focusRingViolations("packages/ui-kit/src/x.tsx", source)).toEqual([
      "packages/ui-kit/src/x.tsx:1: outline-none without FOCUS_RING",
      "packages/ui-kit/src/x.tsx:2: focus-visible:ring-2 (use FOCUS_RING)",
      "packages/ui-kit/src/x.tsx:2: focus-visible:ring-accent (use FOCUS_RING)",
      "packages/ui-kit/src/x.tsx:4: coarse:focus-visible:ring-inset (use FOCUS_RING)",
    ]);
    expect(
      focusRingViolations("packages/ui-kit/src/x.tsx", source, { "packages/ui-kit/src/x.tsx": "test" }),
    ).toHaveLength(3);
    expect(focusRingViolations(FOCUS_RING_FILE, source)).toEqual([]);
  });
});

describe("opacity on text (m6-accessibility item 5)", () => {
  it("is used only to show, hide or mark a disabled or read-only control in ui-kit", async () => {
    const files = sources(["packages/ui-kit/src"], /\.tsx?$/);
    expect((await readSources(files)).flatMap(({ file, source }) => opacityViolations(file, source))).toEqual(
      [],
    );
  });

  it("fails on a dimmed row or a hover fade, and allows disabled, read-only and on/off", () => {
    const source = [
      `const a = cn("p-2", hidden && "opacity-60");`,
      `const b = "border-accent hover:opacity-90 disabled:opacity-50 read-only:opacity-80";`,
      `const c = cn(loaded ? "opacity-100" : "opacity-0", "aria-disabled:opacity-50");`,
      `const d = "[&_svg]:opacity-40";`,
    ].join("\n");
    expect(opacityViolations("packages/ui-kit/src/x.tsx", source)).toEqual([
      "packages/ui-kit/src/x.tsx:1: opacity-60 (use a colour token)",
      "packages/ui-kit/src/x.tsx:2: hover:opacity-90 (use a colour token)",
      "packages/ui-kit/src/x.tsx:4: [&_svg]:opacity-40 (use a colour token)",
    ]);
    expect(
      opacityViolations("packages/ui-kit/src/x.tsx", source, { "packages/ui-kit/src/x.tsx": "test" }),
    ).toEqual([]);
  });
});

describe("reduced motion (m6-accessibility item 15)", () => {
  it("stops every ui-kit animation and transition", async () => {
    const files = sources(["packages/ui-kit/src"], /\.tsx?$/);
    expect(files).toContain("packages/ui-kit/src/drawer.tsx");
    expect(
      (await readSources(files)).flatMap(({ file, source }) => reducedMotionViolations(file, source)),
    ).toEqual([]);
  });

  it("fails on a transition or animation without its partner under the same variants", () => {
    const source = [
      `const a = "transition-transform duration-200";`,
      `const b = cn("animate-pulse", "motion-reduce:animate-none");`,
      `const c = "fine:transition-shadow fine:duration-200";`,
      `const d = "coarse:before:transition-shadow coarse:before:motion-reduce:transition-none data-held:transition-none";`,
      `const e = "motion-safe:animate-spin transition-[translate,opacity]";`,
    ].join("\n");
    expect(reducedMotionViolations("packages/ui-kit/src/x.tsx", source)).toEqual([
      "packages/ui-kit/src/x.tsx:1: transition-transform without motion-reduce:transition-none",
      "packages/ui-kit/src/x.tsx:3: fine:transition-shadow without fine:motion-reduce:transition-none",
      "packages/ui-kit/src/x.tsx:5: transition-[translate,opacity] without motion-reduce:transition-none",
    ]);
  });
});
