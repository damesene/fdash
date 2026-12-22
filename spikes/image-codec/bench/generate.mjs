// Generates the test images into the folder given as the first argument (not committed).
// Runs without the permission model; uses wasm-vips only as a generator.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import Vips from "wasm-vips";

const out = process.argv[2];
if (out === undefined) throw new Error("usage: node bench/generate.mjs <out-dir>");
await mkdir(out, { recursive: true });
const vips = await Vips({ dynamicLibraries: [] });

/** A photo-like picture: smooth colour gradients, Perlin texture and fine noise (hard to compress). */
function photoLike(width, height) {
  const perlin = vips.Image.perlin(width, height, { cell_size: 256 }).linear(80, 128);
  const fine = vips.Image.gaussnoise(width, height, { sigma: 18, mean: 0 });
  const x = vips.Image.xyz(width, height);
  const gx = x.extractBand(0).linear(255 / width, 0);
  const gy = x.extractBand(1).linear(255 / height, 0);
  const r = gx.add(perlin).linear(0.5, 0).add(fine);
  const g = gy.add(perlin).linear(0.5, 0).add(fine);
  const b = perlin.add(fine.linear(1.5, 0)).linear(0.8, 20);
  return r.bandjoin([g, b]).cast("uchar");
}

const jpeg = photoLike(4000, 3000);
await writeFile(join(out, "photo-12mp.jpg"), jpeg.writeToBuffer(".jpg", { Q: 90 }));

const rgb = photoLike(4000, 3000);
const alpha = vips.Image.worley(4000, 3000, { cell_size: 300 }).linear(4, 0).cast("uchar");
const png = rgb.bandjoin(alpha);
await writeFile(join(out, "alpha-4000x3000.png"), png.writeToBuffer(".png", { compression: 6 }));

const webp = photoLike(1732, 1155);
await writeFile(join(out, "photo-2mp.webp"), webp.writeToBuffer(".webp", { Q: 82 }));

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300">
<defs><linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="#e33"/><stop offset="1" stop-color="#33e"/></linearGradient></defs>
<rect width="400" height="300" fill="url(#g)"/><circle cx="200" cy="150" r="100" fill="#fff" fill-opacity="0.6"/>
<text x="200" y="160" font-size="40" text-anchor="middle">fdash</text></svg>`;
await writeFile(join(out, "drawing.svg"), svg);
console.log("generated in", out);
