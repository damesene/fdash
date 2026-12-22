// Squoosh codecs (@jsquash/*). Every .wasm comes in through a source phase import, so the plugin
// never calls `fs`: Node's module loader reads it from the plugin's own folder.
import source jpegDecWasm from "../node_modules/@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm";
import source jpegEncWasm from "../node_modules/@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm";
import source pngWasm from "../node_modules/@jsquash/png/codec/pkg/squoosh_png_bg.wasm";
import source resizeWasm from "../node_modules/@jsquash/resize/lib/resize/pkg/squoosh_resize_bg.wasm";
import source webpDecWasm from "../node_modules/@jsquash/webp/codec/dec/webp_dec.wasm";
import source webpEncWasm from "../node_modules/@jsquash/webp/codec/enc/webp_enc_simd.wasm";
import { fitLongestEdge, sniff } from "./common.mjs";

/** The codecs build ImageData, which Node lacks. */
if (globalThis.ImageData === undefined) {
  globalThis.ImageData = class ImageData {
    constructor(data, width, height) {
      this.data = data;
      this.width = width;
      this.height = height;
      this.colorSpace = "srgb";
    }
  };
}

const jpegDec = await import("@jsquash/jpeg/decode.js");
const jpegEnc = await import("@jsquash/jpeg/encode.js");
const png = await import("@jsquash/png/decode.js");
const webpDec = await import("@jsquash/webp/decode.js");
const webpEnc = await import("@jsquash/webp/encode.js");
const resizeMod = await import("@jsquash/resize");

export async function init() {
  await Promise.all([
    jpegDec.init(jpegDecWasm),
    jpegEnc.init(jpegEncWasm),
    png.init(pngWasm),
    webpDec.init(webpDecWasm),
    webpEnc.init(webpEncWasm),
    resizeMod.initResize(resizeWasm),
  ]);
}

export async function render(bytes, size, format, { linearRGB = true } = {}) {
  const kind = sniff(bytes);
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const decoded =
    kind === "jpeg"
      ? await jpegDec.default(ab)
      : kind === "png"
        ? await png.decode(ab)
        : await webpDec.default(ab);
  const { width, height } = fitLongestEdge(decoded.width, decoded.height, size);
  const resized =
    width === decoded.width && height === decoded.height
      ? decoded
      : await resizeMod.default(decoded, { width, height, method: "lanczos3", premultiply: true, linearRGB });
  const out =
    format === "webp"
      ? await webpEnc.default(resized, { quality: 80 })
      : await jpegEnc.default(resized, { quality: 82 });
  return {
    bytes: new Uint8Array(out),
    width,
    height,
    source: { width: decoded.width, height: decoded.height },
  };
}
