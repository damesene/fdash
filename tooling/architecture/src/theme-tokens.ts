/**
 * Colour token rules (AGENTS.md "Styling", docs/architecture.md "Styling"): `theme.css` holds two
 * tiers of colours. The primitive palette (`--fd-palette-*`) holds the only colour literals and is
 * used by `theme.css` alone; the semantic tokens (`--fd-header-bg`, `--fd-selected-fg`, ...) name a
 * role and are what components use, through utilities named like the token. Pure functions over
 * file contents, so the tests can prove each rule fails on a violation and compute contrast.
 */

import { firstShare, type MixSpace, mixColours } from "./colour-mix.ts";

/** Prefix of the primitive palette. */
const PALETTE_PREFIX = "--fd-palette-";

const PALETTE_USE = /--fd-palette-[\w-]+|(?<![\w-])(?:[\w-]+:)*[a-z]+-palette-[\w-]+/g;

/** Uses of the primitive palette (a variable or a utility) in a component source file. */
export function paletteUseViolations(fileName: string, source: string): string[] {
  return [...source.matchAll(PALETTE_USE)].map((match) => {
    const line = source.slice(0, match.index).split("\n").length;
    return `${fileName}:${line}: ${match[0]} (use a semantic token)`;
  });
}

function withoutComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

/**
 * The declarations (`name: value`) of the first block whose selector list holds `prelude`
 * (`:root` also finds `:root, [data-theme] { ... }`).
 */
function block(css: string, prelude: string): ReadonlyArray<readonly [string, string]> {
  const text = withoutComments(css);
  let start = -1;
  for (let open = text.indexOf("{"); open >= 0; open = text.indexOf("{", open + 1)) {
    const before = text.slice(0, open);
    const selectors = before.slice(Math.max(before.lastIndexOf("{"), before.lastIndexOf("}")) + 1);
    if (selectors.split(",").some((selector) => selector.trim() === prelude)) {
      start = open;
      break;
    }
  }
  if (start < 0) return [];
  const body = text.slice(start + 1, text.indexOf("}", start));
  return body
    .split(";")
    .map((declaration) => declaration.trim())
    .filter((declaration) => declaration.startsWith("--"))
    .map((declaration) => {
      const colon = declaration.indexOf(":");
      return [declaration.slice(0, colon).trim(), declaration.slice(colon + 1).trim()] as const;
    });
}

/** The custom properties `:root` declares in theme.css, by name. */
export function rootTokens(css: string): Readonly<Record<string, string>> {
  return Object.fromEntries(block(css, ":root"));
}

/**
 * Violations of the `@theme` colour mapping: every `--color-<name>` maps to `var(--fd-<name>)`,
 * a semantic token of the same name; none maps the palette.
 */
export function themeMappingViolations(css: string): string[] {
  const violations: string[] = [];
  for (const [name, value] of block(css, "@theme inline")) {
    if (!name.startsWith("--color-") || name === "--color-*" || name === "--color-transparent") continue;
    const token = `--fd-${name.slice("--color-".length)}`;
    if (token.startsWith(PALETTE_PREFIX)) violations.push(`palette mapped: ${name}`);
    else if (value !== `var(${token})`) violations.push(`${name} must map to var(${token}), not ${value}`);
  }
  return violations;
}

const COLOUR_LITERAL =
  /#[0-9a-fA-F]{3,8}\b|\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(|\b(Canvas|CanvasText|Highlight|HighlightText)\b/;

/** The colour tokens of the `:root` rule: palette entries and semantic tokens. */
function colourTokens(css: string): ReadonlyArray<readonly [string, string]> {
  return block(css, ":root").filter(
    ([name, value]) =>
      name.startsWith(PALETTE_PREFIX) ||
      /var\(--fd-|light-dark\(|color-mix\(/.test(value) ||
      COLOUR_LITERAL.test(value),
  );
}

/**
 * Violations of the two tiers in `:root`: palette entries are colour literals, semantic tokens
 * hold no literal and refer to the palette or to other semantic tokens only.
 */
export function tierViolations(css: string): string[] {
  const violations: string[] = [];
  for (const [name, value] of colourTokens(css)) {
    if (name.startsWith(PALETTE_PREFIX)) {
      if (!/^#[0-9a-fA-F]{6}$/.test(value)) violations.push(`palette entry is not a hex colour: ${name}`);
    } else if (COLOUR_LITERAL.test(value)) {
      violations.push(`semantic token holds a colour literal: ${name}`);
    }
  }
  return violations;
}

export type Scheme = "light" | "dark";

/** Splits `light-dark(a, b)` arguments at the top-level comma. */
function splitArguments(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of text) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (char === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  parts.push(current.trim());
  return parts;
}

/** A `color-mix()` argument: a colour and its optional percentage (`var(--fd-accent) 15%`). */
function mixArgument(text: string): { readonly colour: string; readonly percent: number | undefined } {
  const trailing = /^([\s\S]*?)\s+(\d+(?:\.\d+)?)%$/.exec(text);
  if (trailing?.[1] !== undefined) return { colour: trailing[1], percent: Number(trailing[2]) };
  const leading = /^(\d+(?:\.\d+)?)%\s+([\s\S]*)$/.exec(text);
  if (leading?.[2] !== undefined) return { colour: leading[2], percent: Number(leading[1]) };
  return { colour: text, percent: undefined };
}

/**
 * The hex value of every colour token of `:root` in a scheme, following `var()`, `light-dark()`
 * and `color-mix()` of opaque colours in `srgb`, `oklab` or `oklch` (`colour-mix.ts`). Tokens that
 * mix with transparency (`transparent`, percentages under 100) have no single value and are left
 * out.
 */
export function resolveColours(css: string, scheme: Scheme): Readonly<Record<string, string>> {
  const raw = new Map(colourTokens(css));
  const resolved: Record<string, string> = {};
  const resolve = (value: string, seen: ReadonlySet<string>): string | undefined => {
    if (/^#[0-9a-fA-F]{6}$/.test(value)) return value.toLowerCase();
    const reference = /^var\((--fd-[\w-]+)\)$/.exec(value);
    if (reference?.[1] !== undefined) {
      const name = reference[1];
      const target = raw.get(name);
      return target === undefined || seen.has(name) ? undefined : resolve(target, new Set([...seen, name]));
    }
    const pair = /^light-dark\(([\s\S]*)\)$/.exec(value);
    if (pair?.[1] !== undefined) {
      const [light = "", dark = ""] = splitArguments(pair[1]);
      return resolve(scheme === "light" ? light : dark, seen);
    }
    const mix = /^color-mix\(\s*in\s+(srgb|oklab|oklch)\s*,([\s\S]*)\)$/.exec(value);
    if (mix?.[1] !== undefined && mix[2] !== undefined) {
      const parts = splitArguments(mix[2]).map(mixArgument);
      const [a, b] = parts;
      if (parts.length !== 2 || a === undefined || b === undefined) return undefined;
      const [x, y] = [resolve(a.colour, seen), resolve(b.colour, seen)];
      const share = firstShare(a.percent, b.percent);
      if (x === undefined || y === undefined || share === null) return undefined;
      return mixColours(mix[1] as MixSpace, x, y, share);
    }
    return undefined;
  };
  for (const [name, value] of raw) {
    const colour = resolve(value, new Set([name]));
    if (colour !== undefined) resolved[name] = colour;
  }
  return resolved;
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255);
  const [r = 0, g = 0, b = 0] = channels.map((channel) =>
    channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The WCAG 2 contrast ratio of two hex colours (1 to 21). */
export function contrastRatio(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}
