// wasm-vips. The main module comes in through a source phase import (no `fs` from plugin code) and
// is handed to Emscripten with `instantiateWasm`; the optional HEIF/JXL side modules are skipped.
// libvips is built with pthreads: Emscripten starts worker threads on the first pipeline.

import Vips from "wasm-vips";
import source vipsWasm from "../node_modules/wasm-vips/lib/vips.wasm";

let vips;

export async function init() {
  vips = await Vips({
    dynamicLibraries: [],
    instantiateWasm: (imports, done) => {
      WebAssembly.instantiate(vipsWasm, imports).then((instance) => done(instance, vipsWasm));
      return {};
    },
  });
  vips.concurrency(1);
  vips.Cache.max(0);
}

export async function render(bytes, size, format) {
  // thumbnail_buffer: shrink-on-load for JPEG and WebP, then a high-quality downscale.
  const image = vips.Image.thumbnailBuffer(bytes, size, { height: size, size: "down" });
  const out =
    format === "webp"
      ? image.writeToBuffer(".webp", { Q: 80 })
      : image.writeToBuffer(".jpg", { Q: 82, strip: true });
  const result = { bytes: new Uint8Array(out), width: image.width, height: image.height };
  image.delete();
  return result;
}
