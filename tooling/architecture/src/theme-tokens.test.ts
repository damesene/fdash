import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { firstShare, mixColours } from "./colour-mix.ts";
import { readSources } from "./read-sources.ts";
import { repoPath } from "./repo-path.ts";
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
    const file = repoPath(repo, join(repo, path));
    return /\.(tsx?|css|html)$/.test(name) && file !== THEME_CSS ? [file] : [];
  });
}

describe("primitive palette", () => {
  it("is used by no component, app or plugin", async () => {
    const files = ["apps/web/src", "packages/ui-kit/src", "plugins"].flatMap(walk);
    expect(files).toContain("packages/ui-kit/src/file-row.tsx");
    expect(
      (await readSources(files)).flatMap(({ file, source }) => paletteUseViolations(file, source)),
    ).toEqual([]);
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
  "--fd-job-partial-bg",
];

/** Text (4.5:1) and outline (3:1) colours with the surfaces they are drawn on. */
const PAIRS: ReadonlyArray<readonly [string, readonly string[], number]> = [
  ["--fd-fg", TEXT_SURFACES, 4.5],
  ["--fd-muted-fg", TEXT_SURFACES, 4.5],
  ["--fd-selected-fg", ["--fd-list-bg", "--fd-surface", "--fd-cursor-bg"], 4.5],
  ["--fd-columns-sort-fg", ["--fd-columns-bg", "--fd-columns-hover-bg"], 4.5],
  ["--fd-accent", ["--fd-tabs-bg", "--fd-list-bg", "--fd-surface"], 4.5],
  ["--fd-accent-fg", ["--fd-accent"], 4.5],
  ["--fd-link-fg", ["--fd-surface"], 4.5],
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
  // A partly done job's note, mark and edge on its fill, the chip, the bar and the jobs panel.
  [
    "--fd-job-partial-fg",
    ["--fd-job-partial-bg", "--fd-job-chip-bg", "--fd-statusbar-bg", "--fd-surface"],
    4.5,
  ],
  ["--fd-plugin-badge-bg", ["--fd-surface", "--fd-list-bg", "--fd-header-bg", "--fd-statusbar-bg"], 3],
  // The selected row's check mark (m6-accessibility item 3) on every row state.
  ["--fd-selected-mark", ["--fd-list-bg", "--fd-selected-bg", "--fd-cursor-bg", "--fd-drop-bg"], 3],
  // Hidden files (m6-accessibility item 5): their name and second line on the list and row states.
  ["--fd-hidden-fg", ["--fd-list-bg", "--fd-selected-bg", "--fd-cursor-bg", "--fd-drop-bg"], 4.5],
  ["--fd-hidden-muted-fg", ["--fd-list-bg", "--fd-selected-bg", "--fd-cursor-bg", "--fd-drop-bg"], 4.5],
  // What a text of a plugin's screen means (ADR-0050), in rows of every state too.
  ...["info", "success", "warning", "error"].map(
    (tone) =>
      [
        `--fd-tone-${tone}`,
        ["--fd-surface", "--fd-list-bg", "--fd-header-bg", "--fd-selected-bg", "--fd-cursor-bg"],
        4.5,
      ] as const,
  ),
  // Form field borders (m6-accessibility item 6) on the areas fields sit on.
  [
    "--fd-control-border",
    [
      "--fd-surface",
      "--fd-list-bg",
      "--fd-header-bg",
      "--fd-pathbar-bg",
      "--fd-pathbar-active-bg",
      "--fd-statusbar-bg",
    ],
    3,
  ],
  // The keyboard focus ring (m6-accessibility item 2): 3:1 on every area a focusable control sits on.
  [
    "--fd-focus-ring",
    [...TEXT_SURFACES, "--fd-job-failed-bg", "--fd-accent-tint", "--fd-accent-tint-strong"],
    3,
  ],
];

/** Neighbouring areas that must be told apart (top to bottom in a panel). */
const NEIGHBOURS: ReadonlyArray<readonly [string, string]> = [
  ["--fd-header-bg", "--fd-tabs-bg"],
  ["--fd-tabs-bg", "--fd-tab-active-bg"],
  ["--fd-tabs-bg", "--fd-tab-current-bg"],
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

/**
 * Tokens that come from the accent (owner decision 2026-12-22): changing `--fd-accent` alone
 * recolours each of them, in both themes.
 */
const ACCENT_DERIVED = [
  "--fd-accent-tint",
  "--fd-accent-tint-strong",
  "--fd-notice-bg",
  "--fd-folder-icon-fill",
  "--fd-pathbar-active-bg",
  "--fd-tab-current-bg",
  "--fd-selected-bg",
  "--fd-cursor-bg",
  "--fd-drop-bg",
  "--fd-job-progress-bg",
  "--fd-link-fg",
  "--fd-focus-ring",
  "--fd-tab-accent",
  "--fd-tab-insert",
  "--fd-columns-sort-fg",
  "--fd-cursor-outline",
  "--fd-drop-outline",
  "--fd-drag-copy",
  "--fd-plugin-badge-bg",
];

describe("accent", () => {
  const ACCENT = /--fd-accent:[^;]+;/;
  const recoloured = theme.replace(
    ACCENT,
    "--fd-accent: light-dark(var(--fd-palette-red-700), var(--fd-palette-red-400));",
  );

  it.each<Scheme>(["light", "dark"])("recolours every derived token in the %s theme", (scheme) => {
    expect(recoloured).not.toBe(theme);
    const before = resolveColours(theme, scheme);
    const after = resolveColours(recoloured, scheme);
    for (const token of ACCENT_DERIVED) {
      expect(before[token], `${token} resolves`).toMatch(/^#[0-9a-f]{6}$/);
      expect(after[token], `${token} follows the accent`).not.toBe(before[token]);
    }
  });

  it("keeps a token a theme sets itself", () => {
    const own = recoloured.replace(/--fd-cursor-bg:[^;]+;/, "--fd-cursor-bg: var(--fd-palette-amber-100);");
    expect(resolveColours(own, "light")["--fd-cursor-bg"]).toBe("#fff4d6");
    expect(resolveColours(own, "light")["--fd-selected-bg"]).not.toBe(
      resolveColours(theme, "light")["--fd-selected-bg"],
    );
  });
});

describe("color-mix evaluation", () => {
  // Reference values: Chromium's rendering of the same color-mix() (a canvas pixel, 2026-12-22).
  it.each([
    ["oklch", "#1a52c4", "#ffffff", 0.15, "#dbe6f9"],
    ["oklch", "#6aa8ff", "#000000", 0.4, "#182c48"],
    ["oklch", "#1a52c4", "#ffffff", 0.21, "#cddcf6"],
    ["oklch", "#6aa8ff", "#000000", 0.47, "#21395b"],
    ["srgb", "#000000", "#ffffff", 0.5, "#808080"],
    ["oklab", "#ff0000", "#0000ff", 0.5, "#8c53a2"],
    ["oklch", "#6aa8ff", "#1c2128", 0.25, "#2f4058"],
  ] as const)("mixes in %s: %s and %s at %s", (space, a, b, share, expected) => {
    expect(mixColours(space, a, b, share)).toBe(expected);
  });

  it("normalises the percentages and leaves partly transparent mixes out", () => {
    expect(firstShare(15, undefined)).toBe(0.15);
    expect(firstShare(undefined, 85)).toBeCloseTo(0.15, 10);
    expect(firstShare(undefined, undefined)).toBe(0.5);
    expect(firstShare(30, 90)).toBe(0.25);
    expect(firstShare(20, 30)).toBeNull();
  });

  it("resolves a mix of tokens per scheme", () => {
    const css = `@layer base { :root { --fd-palette-a: #ffffff; --fd-palette-b: #000000;
      --fd-fg: light-dark(var(--fd-palette-b), var(--fd-palette-a));
      --fd-list-bg: color-mix(in srgb, var(--fd-fg) 50%, var(--fd-palette-a));
      --fd-hover-bg: color-mix(in srgb, var(--fd-fg) 9%, transparent);
      --fd-surface: light-dark(color-mix(in oklch, 25% var(--fd-fg), var(--fd-palette-a)), var(--fd-fg)); } }`;
    expect(resolveColours(css, "light")["--fd-list-bg"]).toBe("#808080");
    expect(resolveColours(css, "dark")["--fd-list-bg"]).toBe("#ffffff");
    expect(resolveColours(css, "light")["--fd-hover-bg"]).toBeUndefined();
    expect(resolveColours(css, "light")["--fd-surface"]).toMatch(/^#[0-9a-f]{6}$/);
    expect(resolveColours(css, "dark")["--fd-surface"]).toBe("#ffffff");
  });
});
