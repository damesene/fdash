import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { THEME_CSS } from "./styling.ts";
import {
  contrastRatio,
  paletteUseViolations,
  resolveColours,
  rootTokens,
  type Scheme,
  themeMappingViolations,
  tierViolations,
} from "./theme-tokens.ts";

/**
 * Colour tokens (AGENTS.md "Styling"): the primitive palette stays inside theme.css, components use
 * semantic tokens only, and text meets WCAG AA on every surface it is drawn on, in both themes.
 */

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const read = (file: string) => readFileSync(join(repo, file), "utf8");
const theme = read(THEME_CSS);

function walk(dir: string): string[] {
  return readdirSync(join(repo, dir)).flatMap((name) => {
    if (name === "node_modules" || name === "dist") return [];
    const path = join(dir, name);
    if (statSync(join(repo, path)).isDirectory()) return walk(path);
    return /\.(tsx?|css|html)$/.test(name) && path !== THEME_CSS ? [relative(repo, join(repo, path))] : [];
  });
}

describe("primitive palette", () => {
  it("is used by no component, app or plugin", () => {
    const files = ["apps/web/src", "packages/ui-kit/src", "plugins"].flatMap(walk);
    expect(files).toContain("packages/ui-kit/src/file-row.tsx");
    expect(files.flatMap((file) => paletteUseViolations(file, read(file)))).toEqual([]);
  });

  it("fails on a palette variable or utility in a component", () => {
    const source = [
      `const a = <div className="bg-header-bg text-muted-fg" />;`,
      `const b = <div className="bg-palette-gray-100 fine:hover:text-palette-red-700" />;`,
      `const c = <div className="bg-(--fd-palette-blue-700)" />;`,
    ].join("\n");
    expect(paletteUseViolations("x.tsx", source)).toEqual([
      "x.tsx:2: bg-palette-gray-100 (use a semantic token)",
      "x.tsx:2: fine:hover:text-palette-red-700 (use a semantic token)",
      "x.tsx:3: --fd-palette-blue-700 (use a semantic token)",
    ]);
  });
});

describe("theme.css colour tiers", () => {
  it("maps only semantic tokens to utilities, each named like its token", () => {
    expect(themeMappingViolations(theme)).toEqual([]);
  });

  it("keeps colour literals in the palette and semantic tokens on palette or semantic references", () => {
    expect(tierViolations(theme)).toEqual([]);
  });

  it("fails on a mapped palette, a renamed mapping and a literal in a semantic token", () => {
    const css = `
      @theme inline { --color-*: initial; --color-palette-gray-50: var(--fd-palette-gray-50);
        --color-header: var(--fd-header-bg); --color-fg: var(--fd-fg); }
      @layer base { :root { --fd-palette-gray-50: #f4f6f8; --fd-palette-bad: red;
        --fd-fg: light-dark(var(--fd-palette-gray-50), #000000); --fd-list-bg: Canvas; } }`;
    expect(themeMappingViolations(css)).toEqual([
      "palette mapped: --color-palette-gray-50",
      "--color-header must map to var(--fd-header), not var(--fd-header-bg)",
    ]);
    expect(tierViolations(css)).toEqual([
      "palette entry is not a hex colour: --fd-palette-bad",
      "semantic token holds a colour literal: --fd-fg",
      "semantic token holds a colour literal: --fd-list-bg",
    ]);
  });
});

/** Surfaces body text is drawn on. */
const TEXT_SURFACES = [
  "--fd-surface",
  "--fd-notice-bg",
  "--fd-header-bg",
  "--fd-tabs-bg",
  "--fd-tab-active-bg",
  "--fd-tab-current-bg",
  "--fd-tab-pill-bg",
  "--fd-pathbar-bg",
  "--fd-pathbar-active-bg",
  "--fd-columns-bg",
  "--fd-columns-hover-bg",
  "--fd-list-bg",
  "--fd-statusbar-bg",
  "--fd-selected-bg",
  "--fd-cursor-bg",
  "--fd-drop-bg",
  "--fd-job-chip-bg",
  "--fd-job-waiting-bg",
  "--fd-job-progress-bg",
];

/** Text (4.5:1) and outline (3:1) colours with the surfaces they are drawn on. */
const PAIRS: ReadonlyArray<readonly [string, readonly string[], number]> = [
  ["--fd-fg", TEXT_SURFACES, 4.5],
  ["--fd-muted-fg", TEXT_SURFACES, 4.5],
  ["--fd-selected-fg", ["--fd-list-bg", "--fd-surface", "--fd-cursor-bg"], 4.5],
  ["--fd-columns-sort-fg", ["--fd-columns-bg", "--fd-columns-hover-bg"], 4.5],
  ["--fd-accent", ["--fd-tabs-bg", "--fd-list-bg", "--fd-surface"], 4.5],
  ["--fd-accent-fg", ["--fd-accent"], 4.5],
  // An error in the status line (owner decision 2026-12-21) is drawn on its background.
  ["--fd-danger", ["--fd-surface", "--fd-statusbar-bg"], 4.5],
  ["--fd-danger-fg", ["--fd-danger"], 4.5],
  ["--fd-cursor-outline", ["--fd-list-bg", "--fd-selected-bg", "--fd-cursor-bg"], 3],
  ["--fd-cursor-inactive-outline", ["--fd-list-bg"], 3],
  ["--fd-drop-outline", ["--fd-list-bg", "--fd-tabs-bg", "--fd-drop-bg"], 3],
  ["--fd-drag-copy", ["--fd-surface"], 4.5],
  ["--fd-drag-move", ["--fd-surface"], 4.5],
  ["--fd-plugin-badge-fg", ["--fd-plugin-badge-bg"], 4.5],
  // Tabs (owner decision 2026-12-21): the active panel's accent line on its tab and the strip, the
  // borders and separators of the browser tabs on the strip.
  ["--fd-tab-accent", ["--fd-tab-current-bg", "--fd-tabs-bg"], 3],
  // The jobs bar's chips: labels and glyphs on every chip tint (owner decision 2026-12-21).
  ["--fd-fg", ["--fd-job-failed-bg"], 4.5],
  ["--fd-danger", ["--fd-job-failed-bg"], 4.5],
  ["--fd-accent", ["--fd-job-waiting-bg", "--fd-job-chip-bg"], 4.5],
  ["--fd-muted-fg", ["--fd-job-failed-bg"], 4.5],
  ["--fd-job-failed-border", ["--fd-statusbar-bg"], 3],
  ["--fd-plugin-badge-bg", ["--fd-surface", "--fd-list-bg", "--fd-header-bg", "--fd-statusbar-bg"], 3],
];

/** Neighbouring areas that must be told apart (top to bottom in a panel). */
const NEIGHBOURS: ReadonlyArray<readonly [string, string]> = [
  ["--fd-header-bg", "--fd-tabs-bg"],
  ["--fd-tabs-bg", "--fd-tab-active-bg"],
  ["--fd-tabs-bg", "--fd-tab-current-bg"],
  ["--fd-tabs-bg", "--fd-tab-pill-bg"],
  ["--fd-tabs-bg", "--fd-pathbar-bg"],
  ["--fd-pathbar-bg", "--fd-pathbar-active-bg"],
  ["--fd-pathbar-bg", "--fd-columns-bg"],
  ["--fd-pathbar-active-bg", "--fd-columns-bg"],
  ["--fd-columns-bg", "--fd-list-bg"],
  ["--fd-list-bg", "--fd-statusbar-bg"],
];

describe.each<Scheme>(["light", "dark"])("%s theme", (scheme) => {
  const colours = resolveColours(theme, scheme);
  const colour = (token: string) => {
    const value = colours[token];
    if (value === undefined) throw new Error(`${token} has no ${scheme} value`);
    return value;
  };

  it.each(PAIRS)("%s meets its contrast on its surfaces", (fg, surfaces, minimum) => {
    const ratios = Object.fromEntries(
      surfaces.map((surface) => [
        surface,
        Math.round(contrastRatio(colour(fg), colour(surface)) * 100) / 100,
      ]),
    );
    for (const [surface, ratio] of Object.entries(ratios)) {
      expect(ratio, `${fg} on ${surface}`).toBeGreaterThanOrEqual(minimum);
    }
  });

  it("gives neighbouring areas different shades", () => {
    for (const [a, b] of NEIGHBOURS) expect(colour(a), `${a} vs ${b}`).not.toBe(colour(b));
  });
});

/** Every part of both cursors is a theme token (owner 2026-12-20). */
const CURSOR_COLOURS = ["--fd-cursor-bg", "--fd-cursor-outline", "--fd-cursor-inactive-outline"];
const CURSOR_STYLES = ["--fd-cursor-outline-style", "--fd-cursor-inactive-outline-style"];

describe("cursor tokens", () => {
  const tokens = rootTokens(theme);

  it.each<Scheme>(["light", "dark"])("give both cursors their colours in the %s theme", (scheme) => {
    const colours = resolveColours(theme, scheme);
    for (const token of CURSOR_COLOURS) expect(colours[token], token).toMatch(/^#[0-9a-f]{6}$/i);
    // The inactive panel's fill may be none (outline only, as chosen) or a colour.
    const inactiveFill = colours["--fd-cursor-inactive-bg"] ?? tokens["--fd-cursor-inactive-bg"];
    expect(inactiveFill).toMatch(/^(#[0-9a-f]{6}|transparent)$/i);
  });

  it("give both cursors an outline style", () => {
    for (const token of CURSOR_STYLES) {
      expect(tokens[token], token).toMatch(/^(solid|dashed|dotted|double|none)$/);
    }
  });
});

describe("contrast computation", () => {
  it("matches the WCAG reference values", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
    expect(contrastRatio("#ffffff", "#ffffff")).toBe(1);
  });

  it("resolves var() and light-dark() per scheme and skips mixes", () => {
    const css = `@layer base { :root { --fd-palette-a: #ffffff; --fd-palette-b: #000000;
      --fd-fg: light-dark(var(--fd-palette-b), var(--fd-palette-a)); --fd-list-bg: var(--fd-fg);
      --fd-hover-bg: color-mix(in srgb, var(--fd-fg) 9%, transparent); } }`;
    expect(resolveColours(css, "light")).toEqual({
      "--fd-palette-a": "#ffffff",
      "--fd-palette-b": "#000000",
      "--fd-fg": "#000000",
      "--fd-list-bg": "#000000",
    });
    expect(resolveColours(css, "dark")["--fd-list-bg"]).toBe("#ffffff");
  });
});
