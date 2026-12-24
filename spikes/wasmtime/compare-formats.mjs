// What today's renditions plugin and its Rust twin make of the same pictures: which kinds each reads, the size of the
// WebP and how near it is to the original. No times. Usage (paths absolute):
//   node compare-formats.mjs <fdash-server> <app folder with the plugin host> <plugins, JS> <plugins, Wasm> <wasm host> <work folder>
import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [server, app, jsPlugins, wasmPlugins, wasmHost, work] = process.argv.slice(2);
const vipsFile = join(jsPlugins, "renditions/dist/vendor/wasm-vips/vips-node.mjs");
const vips = await (await import(pathToFileURL(vipsFile))).default({ dynamicLibraries: [] });

const photo = (width, height, noise = 6) => {
  const { Image } = vips;
  // Zones of every frequency under a slope, with a little noise: edges, texture and smooth parts.
  const zone = Image.zone(width, height).linear(60, 0);
  const slope = Image.grey(width, height).linear(120, 70);
  const band = (seed, factor) =>
    slope
      .linear(factor, 0)
      .add(zone)
      .add(Image.gaussnoise(width, height, { sigma: noise, mean: 0, seed }));
  const bands = [band(1, 1), band(2, 0.8), band(3, 1.1)];
  return bands[0].bandjoin(bands.slice(1)).cast("uchar").copy({ interpretation: "srgb" }).copyMemory();
};
const big = photo(4000, 3000);
const small = photo(900, 600);
const alpha = small.bandjoin(vips.Image.grey(900, 600).linear(255, 0).cast("uchar"));
const colourful = small
  .linear([1.2, 0.1, 0.3], [40, 10, 20])
  .cast("uchar")
  .copy({ interpretation: "srgb" })
  .copyMemory();
const grey = small.colourspace("b-w");
const frames = small.join(small.invert(), "vertical").copyMemory();

const half = (bytes) => bytes.slice(0, bytes.length / 2);
const SAMPLES = {
  "photo-12mp.jpg": () => big.writeToBuffer(".jpg", { Q: 90 }),
  // The most the plugin takes, 24 megapixels: does it fit into the plugin's memory limit?
  "largest.jpg": () => photo(6000, 4000).writeToBuffer(".jpg", { Q: 90 }),
  "largest-progressive.jpg": () => photo(6000, 4000).writeToBuffer(".jpg", { Q: 90, interlace: true }),
  "largest-alpha.png": () => photo(6000, 4000).bandjoin([200]).cast("uchar").writeToBuffer(".png"),
  "largest.webp": () => photo(6000, 4000).writeToBuffer(".webp", { Q: 80 }),
  "largest-progressive-420.jpg": () =>
    photo(6000, 4000).writeToBuffer(".jpg", { Q: 90, interlace: true, subsample_mode: "on" }),
  // Half a file, as after a broken download.
  "cut.jpg": () => half(small.writeToBuffer(".jpg", { Q: 90 })),
  "cut-progressive.jpg": () => half(small.writeToBuffer(".jpg", { Q: 90, interlace: true })),
  "cut.png": () => half(small.writeToBuffer(".png")),
  "cut.webp": () => half(small.writeToBuffer(".webp", { Q: 85 })),
  "progressive.jpg": () => small.writeToBuffer(".jpg", { Q: 90, interlace: true }),
  "no-subsampling.jpg": () => small.writeToBuffer(".jpg", { Q: 95, subsample_mode: "off" }),
  "grey.jpg": () => grey.writeToBuffer(".jpg", { Q: 90 }),
  "cmyk.jpg": () => small.colourspace("cmyk").writeToBuffer(".jpg", { Q: 90 }),
  "cmyk-no-profile.jpg": () => small.colourspace("cmyk").writeToBuffer(".jpg", { Q: 90, keep: "none" }),
  // As phones write it: other numbers for the same colours, and the profile that says so.
  "display-p3.jpg": () =>
    colourful.iccTransform("p3", { input_profile: "srgb" }).writeToBuffer(".jpg", { Q: 90 }),
  "colourful.jpg": () => colourful.writeToBuffer(".jpg", { Q: 90 }),
  "rgb.png": () => small.writeToBuffer(".png"),
  "alpha.png": () => alpha.writeToBuffer(".png"),
  "interlaced.png": () => small.writeToBuffer(".png", { interlace: true }),
  "palette.png": () => small.writeToBuffer(".png", { palette: true }),
  "grey-1-bit.png": () => grey.writeToBuffer(".png", { bitdepth: 1 }),
  "16-bit.png": () => small.colourspace("rgb16").writeToBuffer(".png"),
  "lossy.webp": () => small.writeToBuffer(".webp", { Q: 85 }),
  "lossless.webp": () => small.writeToBuffer(".webp", { lossless: true }),
  "alpha.webp": () => alpha.writeToBuffer(".webp", { Q: 85 }),
  "animated.webp": () => {
    const animation = frames.copy();
    animation.setInt("page-height", 600);
    return animation.writeToBuffer(".webp", { Q: 85 });
  },
  ...Object.fromEntries(
    [2, 3, 4, 5, 6, 7, 8].map((orientation) => [
      `orientation-${orientation}.jpg`,
      () => {
        const turned = small.copy();
        turned.setInt("orientation", orientation);
        return turned.writeToBuffer(".jpg", { Q: 90 });
      },
    ]),
  ),
};

await rm(work, { recursive: true, force: true });
await mkdir(join(work, "pictures"), { recursive: true });
const names = [];
for (const [name, make] of Object.entries(SAMPLES)) {
  try {
    await writeFile(join(work, "pictures", name), make());
    names.push(name);
  } catch (error) {
    console.log(`${name}: not made: ${error.message ?? error}`);
  }
}

async function renditions(label, variables, edge, port) {
  const config = join(work, `config-${label}-${edge}`);
  await mkdir(config, { recursive: true });
  const own = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^fdash_/i.test(name)));
  const core = spawn(server, [], {
    stdio: ["ignore", "ignore", "inherit"],
    env: {
      ...own,
      FDASH_CONFIG: join(config, "fdash.yaml"),
      FDASH_ROOTS: `a=${join(work, "pictures")}:rw`,
      FDASH_HOST: "127.0.0.1",
      FDASH_PORT: String(port),
      FDASH_APP_DIR: app,
      ...variables,
    },
  });
  const api = `http://127.0.0.1:${port}/api/v1`;
  try {
    while (!(await fetch(`${api}/health`).catch(() => undefined))?.ok) await new Promise(setImmediate);
    const response = await fetch(`${api}/fs/hints`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-fdash": "1" },
      body: JSON.stringify({
        edge,
        items: names.map((name) => ({ path: { rootId: "a", segments: [name] }, rendition: true })),
      }),
    });
    const { items } = await response.json();
    const made = [];
    for (const { rendition } of items) {
      const answer = await fetch(`${api}/fs/rendition?token=${encodeURIComponent(rendition.token)}`);
      made.push(
        answer.ok
          ? new Uint8Array(await answer.arrayBuffer())
          : `HTTP ${answer.status} ${(await answer.json()).error.message}`,
      );
    }
    return made;
  } finally {
    core.kill();
    await new Promise((done) => core.once("exit", done));
  }
}

/** Peak signal-to-noise ratio in dB against the original made as small by libvips itself, both on black. */
function nearness(webp, original) {
  const flat = (image) => (image.hasAlpha() ? image.flatten() : image).colourspace("srgb").cast("float");
  const converted = { height: undefined, size: "force", export_profile: "srgb" };
  const made = flat(vips.Image.newFromBuffer(webp));
  const target = flat(
    vips.Image.thumbnailBuffer(original, made.width, { ...converted, height: made.height }),
  );
  const error = made.subtract(target);
  const mean = error.multiply(error).avg();
  return { size: `${made.width}x${made.height}`, db: mean === 0 ? 99 : 10 * Math.log10((255 * 255) / mean) };
}

const { readFile } = await import("node:fs/promises");
let port = 18600;
for (const edge of [128, 512, 2048]) {
  const js = await renditions(
    "js",
    { FDASH_BUILTIN_PLUGINS_DIR: jsPlugins, FDASH_NODE: process.execPath },
    edge,
    port++,
  );
  const rust = await renditions(
    "rust",
    { FDASH_BUILTIN_PLUGINS_DIR: wasmPlugins, FDASH_NODE: wasmHost },
    edge,
    port++,
  );
  console.log(`\nlonger edge ${edge}: today | Rust (bytes, size, dB)`);
  for (const [index, name] of names.entries()) {
    const original = await readFile(join(work, "pictures", name));
    const shown = [js[index], rust[index]].map((made) => {
      if (typeof made === "string") return made;
      // Comparing the largest would take more memory than libvips gets here.
      if (name.startsWith("largest")) return `${String(made.length).padStart(7)} made`;
      const { size, db } = nearness(made, original);
      return `${String(made.length).padStart(7)} ${size} ${db.toFixed(1)}`;
    });
    console.log(`${name.padEnd(20)} ${shown.join(" | ")}`);
  }
}
process.exit(0);
