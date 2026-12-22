// The Squoosh codecs (`@jsquash/*`, ADR-0034 fallback codec). Every `.wasm` comes in through a
// source phase import, which the build inlines into `dist/server.js`: plugin code never reads a
// file. Plain JavaScript because TypeScript does not type `import source` yet; `squoosh.d.ts`
// declares what it exports.
import source jpegDecWasm from "../node_modules/@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm";
import source pngWasm from "../node_modules/@jsquash/png/codec/pkg/squoosh_png_bg.wasm";
import source resizeWasm from "../node_modules/@jsquash/resize/lib/resize/pkg/squoosh_resize_bg.wasm";
import source webpDecWasm from "../node_modules/@jsquash/webp/codec/dec/webp_dec.wasm";
import source webpEncWasm from "../node_modules/@jsquash/webp/codec/enc/webp_enc_simd.wasm";

/** The codecs build `ImageData`, which Node lacks. */
class PlainImageData {
  constructor(data, width, height) {
    this.data = data;
    this.width = width;
    this.height = height;
    this.colorSpace = "srgb";
  }
}

let codecs;

export async function loadSquoosh() {
  if (codecs !== undefined) return codecs;
  if (globalThis.ImageData === undefined) globalThis.ImageData = PlainImageData;
  const [jpegDec, png, webpDec, webpEnc, resize] = await Promise.all([
    import("@jsquash/jpeg/decode.js"),
    import("@jsquash/png/decode.js"),
    import("@jsquash/webp/decode.js"),
    import("@jsquash/webp/encode.js"),
    import("@jsquash/resize"),
  ]);
  await Promise.all([
    jpegDec.init(jpegDecWasm),
    png.init(pngWasm),
    webpDec.init(webpDecWasm),
    webpEnc.init(webpEncWasm),
    resize.initResize(resizeWasm),
  ]);
  const pixels = (image) => ({
    width: image.width,
    height: image.height,
    data: new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength),
  });
  const imageData = (p) =>
    new PlainImageData(
      new Uint8ClampedArray(p.data.buffer, p.data.byteOffset, p.data.byteLength),
      p.width,
      p.height,
    );
  const buffer = (bytes) => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  codecs = {
    decode: async (format, bytes) =>
      pixels(
        format === "jpeg"
          ? await jpegDec.default(buffer(bytes))
          : format === "png"
            ? await png.decode(buffer(bytes))
            : await webpDec.default(buffer(bytes)),
      ),
    resize: async (p, width, height) =>
      pixels(
        await resize.default(imageData(p), {
          width,
          height,
          method: "lanczos3",
          premultiply: true,
          // Gamma space: much faster and hard to tell apart at these sizes (spike, ADR-0034).
          linearRGB: false,
          fitMethod: "stretch",
        }),
      ),
    encodeWebp: async (p, quality) => new Uint8Array(await webpEnc.default(imageData(p), { quality })),
  };
  return codecs;
}
