/**
 * The fdash app icon, built from one parametric construction (owner choice J3, 2026-12-20).
 *
 * A slanted "F" with a tapered dash: height H, stroke 0.18 H, width H/phi, middle arm = top arm/phi,
 * gaps above and below the middle arm 1 : phi, dash length = width, slant tan = 1/phi^2. Every icon
 * file is generated from these numbers by `generate-icons.mjs`; change them here, never the files.
 */

const PHI = (1 + Math.sqrt(5)) / 2;
const SIZE = 512;
const RADIUS = 116;
const GRADIENT = ["#4338ca", "#0ea5e9"];

/** Glyph presets: the full icon, the maskable one (inside the 80 % safe circle) and the small favicon. */
const PRESETS = {
  any: { height: 290, stroke: 0.18, corner: 9, centre: [256, 250] },
  maskable: { height: 230, stroke: 0.18, corner: 8, centre: [250, 256] },
  apple: { height: 260, stroke: 0.18, corner: 8, centre: [252, 256] },
  favicon: { height: 300, stroke: 0.24, corner: 12, centre: [250, 256] },
};

function glyphPath({ height: h, stroke, corner, centre }, fill) {
  const w = stroke * h;
  const width = h / PHI;
  const mid = w + (width - w) / PHI;
  const midY = w + (h - 2 * w) / (1 + PHI) + w / 2;
  const top = midY - w / 2;
  const bottom = midY + w / 2;
  const points = [
    [0, 0],
    [width, 0],
    [width, w],
    [w, w],
    [w, top],
    [mid, top],
    [mid, bottom],
    [w, bottom],
    [w, h],
    [0, h],
    [0, bottom],
    [-width, top],
    [0, top],
  ];
  const tan = 1 / PHI ** 2;
  const xs = points.map(([x, y]) => x - tan * (y - h / 2));
  const dx = centre[0] - (Math.min(...xs) + Math.max(...xs)) / 2;
  const dy = centre[1] - h / 2;
  const d = `M${points.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(" L")} Z`;
  const slant = ((-Math.atan(tan) * 180) / Math.PI).toFixed(2);
  return (
    `<g transform="translate(${dx.toFixed(1)} ${dy.toFixed(1)}) translate(0 ${h / 2}) skewX(${slant}) translate(0 ${-h / 2})">` +
    `<path d="${d}" fill="${fill}" stroke="${fill}" stroke-width="${2 * corner}" stroke-linejoin="round"/></g>`
  );
}

const GRADIENT_DEFS =
  `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${GRADIENT[0]}"/>` +
  `<stop offset="1" stop-color="${GRADIENT[1]}"/></linearGradient></defs>`;

/**
 * One icon as SVG text.
 * - `rounded`: the rounded square (browser tab, installed app on desktop);
 * - `square`: full bleed, the platform cuts the shape (Android maskable, iOS);
 * - `mono`: white glyph on transparent (Android themed icons).
 */
export function iconSvg(preset, shape) {
  const open = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIZE} ${SIZE}" role="img" aria-label="fdash">`;
  if (shape === "mono") return `${open}${glyphPath(PRESETS[preset], "#fff")}</svg>`;
  const rx = shape === "rounded" ? ` rx="${RADIUS}"` : "";
  return `${open}${GRADIENT_DEFS}<rect width="${SIZE}" height="${SIZE}"${rx} fill="url(#g)"/>${glyphPath(PRESETS[preset], "#fff")}</svg>`;
}
