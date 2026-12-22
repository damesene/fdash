// wasm-vips with its resvg side module: rasterise the SVG on stdin to a 1024 px PNG.
import Vips from "wasm-vips";

const t = performance.now();
const vips = await Vips({ dynamicLibraries: ["vips-resvg.wasm"] });
const initMs = performance.now() - t;
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const svg = Buffer.concat(chunks);
const t2 = performance.now();
const image = vips.Image.thumbnailBuffer(svg, 1024, { height: 1024 });
const png = image.writeToBuffer(".png");
console.log(
  JSON.stringify({
    initMs,
    renderMs: performance.now() - t2,
    width: image.width,
    height: image.height,
    bands: image.bands,
    pngBytes: png.length,
    loaders: image.getString?.("vips-loader") ?? "unknown",
  }),
);
