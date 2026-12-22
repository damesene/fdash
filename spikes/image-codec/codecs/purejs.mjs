// Pure JavaScript fallback: jpeg-js and pngjs decode, an area-average downscale in plain JavaScript,
// jpeg-js encodes. No pure JavaScript WebP codec is used, so WebP input and output are unsupported.
import jpeg from "jpeg-js";
import pngjs from "pngjs";
import { fitLongestEdge, sniff } from "./common.mjs";

export async function init() {
  // Nothing to load: plain JavaScript.
}

/** Box filter over the source area of each output pixel (alpha-weighted), good for downscaling. */
function areaAverage(src, sw, sh, dw, dh) {
  const dst = new Uint8ClampedArray(dw * dh * 4);
  const xRatio = sw / dw;
  const yRatio = sh / dh;
  for (let dy = 0; dy < dh; dy++) {
    const y0 = Math.floor(dy * yRatio);
    const y1 = Math.max(y0 + 1, Math.floor((dy + 1) * yRatio));
    for (let dx = 0; dx < dw; dx++) {
      const x0 = Math.floor(dx * xRatio);
      const x1 = Math.max(x0 + 1, Math.floor((dx + 1) * xRatio));
      let r = 0,
        g = 0,
        b = 0,
        a = 0,
        n = 0;
      for (let y = y0; y < y1; y++) {
        let i = (y * sw + x0) * 4;
        for (let x = x0; x < x1; x++, i += 4) {
          const al = src[i + 3];
          r += src[i] * al;
          g += src[i + 1] * al;
          b += src[i + 2] * al;
          a += al;
          n++;
        }
      }
      const o = (dy * dw + dx) * 4;
      if (a > 0) {
        dst[o] = r / a;
        dst[o + 1] = g / a;
        dst[o + 2] = b / a;
      }
      dst[o + 3] = a / n;
    }
  }
  return dst;
}

export async function render(bytes, size, format) {
  if (format !== "jpeg") throw new Error("pure JavaScript fallback encodes JPEG only");
  const kind = sniff(bytes);
  let decoded;
  if (kind === "jpeg") {
    decoded = jpeg.decode(bytes, {
      useTArray: true,
      formatAsRGBA: true,
      maxResolutionInMP: 50,
      maxMemoryUsageInMB: 1024,
    });
  } else if (kind === "png") {
    const png = pngjs.PNG.sync.read(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    decoded = { width: png.width, height: png.height, data: png.data };
  } else {
    throw new Error(`pure JavaScript fallback cannot decode ${kind}`);
  }
  const { width, height } = fitLongestEdge(decoded.width, decoded.height, size);
  const pixels = areaAverage(decoded.data, decoded.width, decoded.height, width, height);
  const out = jpeg.encode({ data: pixels, width, height }, 82);
  return {
    bytes: new Uint8Array(out.data),
    width,
    height,
    source: { width: decoded.width, height: decoded.height },
  };
}
