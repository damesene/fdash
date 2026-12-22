/**
 * `color-mix()` of two opaque hex colours as CSS Color 4 and 5 define it (and Chromium computes
 * it), for the theme token checks: the accent tints of theme.css are mixes, and their contrast is
 * computed like any other token's. Supports the `srgb`, `oklab` and `oklch` spaces; in `oklch` an
 * achromatic colour's hue is powerless (missing), so it takes the other colour's, and hues
 * interpolate the shorter way round.
 */

export type MixSpace = "srgb" | "oklab" | "oklch";

type Triple = readonly [number, number, number];

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

function srgbOf(hex: string): Triple {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map(
    (start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255,
  );
  return [r, g, b];
}

function hexOf([r, g, b]: Triple): string {
  const channel = (c: number) =>
    Math.round(Math.min(1, Math.max(0, c)) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${channel(r)}${channel(g)}${channel(b)}`;
}

function oklabOf(rgb: Triple): Triple {
  const [r, g, b] = rgb.map(toLinear) as unknown as Triple;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function srgbFromOklab([lightness, a, b]: Triple): Triple {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear: Triple = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return linear.map(toGamma) as unknown as Triple;
}

/** Chroma below this counts as none: the hue is powerless (CSS Color 4, achromatic colours). */
const ACHROMATIC = 1e-4;

interface Lch {
  readonly l: number;
  readonly c: number;
  /** Degrees; `null`: missing (an achromatic colour). */
  readonly h: number | null;
}

function lchOf(rgb: Triple): Lch {
  const [l, a, b] = oklabOf(rgb);
  const c = Math.hypot(a, b);
  return { l, c, h: c < ACHROMATIC ? null : ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360 };
}

function mixHue(h1: number | null, h2: number | null, p1: number): number {
  if (h1 === null) return h2 ?? 0;
  if (h2 === null) return h1;
  let to = h2;
  if (to - h1 > 180) to -= 360;
  else if (to - h1 < -180) to += 360;
  return h1 * p1 + to * (1 - p1);
}

const lerp = (x: number, y: number, p1: number) => x * p1 + y * (1 - p1);

/**
 * `color-mix(in <space>, a p1, b p2)` with the percentages already normalised: `p1` is the share
 * of `a` (0 to 1). Returns the sRGB hex value, clipped to the gamut.
 */
export function mixColours(space: MixSpace, a: string, b: string, p1: number): string {
  const [x, y] = [srgbOf(a), srgbOf(b)];
  if (space === "srgb")
    return hexOf([0, 1, 2].map((i) => lerp(x[i] ?? 0, y[i] ?? 0, p1)) as unknown as Triple);
  if (space === "oklab") {
    const [u, v] = [oklabOf(x), oklabOf(y)];
    return hexOf(srgbFromOklab([0, 1, 2].map((i) => lerp(u[i] ?? 0, v[i] ?? 0, p1)) as unknown as Triple));
  }
  const [u, v] = [lchOf(x), lchOf(y)];
  const l = lerp(u.l, v.l, p1);
  const c = lerp(u.c, v.c, p1);
  const h = (mixHue(u.h, v.h, p1) * Math.PI) / 180;
  return hexOf(srgbFromOklab([l, c * Math.cos(h), c * Math.sin(h)]));
}

/**
 * The share of the first colour from the two optional percentages of a `color-mix()` (CSS Color
 * 5): one given, the other is the rest; none, half each; both, scaled to sum 100. `null` when they
 * sum to less than 100: the mix is then partly transparent and has no single opaque value.
 */
export function firstShare(p1: number | undefined, p2: number | undefined): number | null {
  const first = p1 ?? (p2 === undefined ? 50 : 100 - p2);
  const second = p2 ?? 100 - first;
  const sum = first + second;
  if (sum <= 0 || sum < 100) return null;
  return first / sum;
}
