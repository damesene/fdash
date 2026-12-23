import { pluginError } from "@fdash-app/plugin-sdk/server";
import { HASH_EDGE, type ImageCodec, type Rendered, WEBP_QUALITY } from "./codec.ts";

/** The part of the `wasm-vips` image API this plugin uses (its own typings need DOM types). */
interface VipsImage {
  readonly width: number;
  readonly height: number;
  hasAlpha(): boolean;
  colourspace(space: string): VipsImage;
  bandjoin(constant: number[]): VipsImage;
  cast(format: string): VipsImage;
  rot(angle: string): VipsImage;
  flip(direction: string): VipsImage;
  thumbnailImage(width: number, options: { height: number; size: string }): VipsImage;
  copyMemory(): VipsImage;
  writeToBuffer(suffix: string, options: Record<string, unknown>): Uint8Array;
  writeToMemory(): Uint8Array;
  delete(): void;
}

interface VipsModule {
  concurrency(threads: number): void;
  Cache: { max(entries: number): void };
  Image: {
    thumbnailBuffer(buffer: Uint8Array, width: number, options: { height: number; size: string }): VipsImage;
  };
}

type VipsFactory = (config: { dynamicLibraries: string[] }) => Promise<VipsModule>;

/** The rotations and flips that turn an image with this EXIF orientation upright. */
const UPRIGHT: Readonly<Record<number, readonly [string | undefined, string | undefined]>> = {
  2: [undefined, "horizontal"],
  3: ["d180", undefined],
  4: [undefined, "vertical"],
  5: ["d90", "horizontal"],
  6: ["d90", undefined],
  7: ["d270", "horizontal"],
  8: ["d270", undefined],
};

/**
 * libvips compiled to WebAssembly with threads: shrink-on-load for JPEG and WebP, so a 12 MP
 * photo becomes a thumbnail in about a tenth of a second. Loaded from the files next to the
 * plugin's bundle (`dist/vendor/wasm-vips`), since its worker threads load the same module
 * file. Only usable in a host started with `--allow-worker` (capability `wasm.threads`).
 */
export async function loadVipsCodec(moduleUrl: string): Promise<ImageCodec> {
  const imported = (await import(/* @vite-ignore */ moduleUrl)) as { default: VipsFactory };
  // No side modules (HEIF, JPEG XL, SVG): phase 1 renders JPEG, PNG and WebP only.
  const vips = await imported.default({ dynamicLibraries: [] });
  vips.concurrency(1);
  vips.Cache.max(0);
  return {
    name: "wasm-vips",
    async render(input, request) {
      const owned: VipsImage[] = [];
      const keep = (image: VipsImage) => {
        owned.push(image);
        return image;
      };
      try {
        let image: VipsImage;
        try {
          // Rendered once into memory: the loader reads sequentially, and the WebP and the
          // placeholder both read the result. A cut file renders with a grey end, as browsers
          // show it; a file libvips cannot read fails here.
          image = keep(
            keep(
              vips.Image.thumbnailBuffer(input, request.maxEdge, { height: request.maxEdge, size: "down" }),
            ).copyMemory(),
          );
        } catch {
          throw pluginError("invalidInput", "The image could not be decoded");
        }
        const [angle, flip] = request.embedded ? (UPRIGHT[request.orientation] ?? []) : [];
        if (angle !== undefined) image = keep(image.rot(angle));
        if (flip !== undefined) image = keep(image.flip(flip));
        const bytes = image.writeToBuffer(".webp", { Q: WEBP_QUALITY, strip: true });
        let small = keep(image.thumbnailImage(HASH_EDGE, { height: HASH_EDGE, size: "down" }));
        small = keep(small.colourspace("srgb"));
        if (!small.hasAlpha()) small = keep(small.bandjoin([255]));
        small = keep(small.cast("uchar"));
        const rendered: Rendered = {
          bytes: new Uint8Array(bytes),
          width: image.width,
          height: image.height,
          small: { width: small.width, height: small.height, data: new Uint8Array(small.writeToMemory()) },
        };
        return rendered;
      } finally {
        for (const image of owned) image.delete();
      }
    },
  };
}
