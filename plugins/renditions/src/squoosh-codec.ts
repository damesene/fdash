import { pluginError } from "@fdash-app/plugin-sdk/server";
import { HASH_EDGE, type ImageCodec, WEBP_QUALITY } from "./codec.ts";
import { sniffFormat } from "./image-header.ts";
import { fitWithin, orient } from "./pixels.ts";

/**
 * The Squoosh codecs (MozJPEG, the `png` crate, libwebp, the `resize` crate), single-threaded:
 * the fallback when the host offers no worker threads. Decodes at full size, resizes before it
 * turns the image upright (cheaper), and encodes WebP.
 */
export async function loadSquooshCodec(): Promise<ImageCodec> {
  const { loadSquoosh } = await import("./squoosh.js");
  const codecs = await loadSquoosh();
  return {
    name: "jsquash",
    async render(input, request) {
      const format = sniffFormat(input);
      if (format === undefined) throw pluginError("unsupported", "Not a JPEG, PNG or WebP image");
      const decoded = await codecs.decode(format, input).catch(() => {
        throw pluginError("invalidInput", "The image could not be decoded");
      });
      const target = fitWithin(decoded.width, decoded.height, request.maxEdge);
      const resized =
        target.width === decoded.width && target.height === decoded.height
          ? decoded
          : await codecs.resize(decoded, target.width, target.height);
      const upright = orient(resized, request.orientation);
      const bytes = await codecs.encodeWebp(upright, WEBP_QUALITY);
      const hashSize = fitWithin(upright.width, upright.height, HASH_EDGE);
      const small =
        hashSize.width === upright.width
          ? upright
          : await codecs.resize(upright, hashSize.width, hashSize.height);
      return { bytes, width: upright.width, height: upright.height, small };
    },
  };
}
