import { join } from "node:path";
import { REPOSITORY } from "./target.ts";

interface VipsImage {
  linear(a: number, b: number): VipsImage;
  cast(format: string): VipsImage;
  copy(options: object): VipsImage;
  writeToBuffer(suffix: string, options?: object): Uint8Array;
}
interface Vips {
  Image: {
    perlin(width: number, height: number, options: object): VipsImage;
    bandjoin(images: VipsImage[]): VipsImage;
  };
}

/** A picture like a photo (Perlin noise), made with a package of the plugin's JavaScript form. */
export async function makePicture(
  width: number,
  height: number,
  suffix: ".jpg" | ".png",
): Promise<Uint8Array> {
  const module = join(REPOSITORY, "plugins/renditions/node_modules/wasm-vips/lib/vips-node.mjs");
  const { default: create } = (await import(module)) as { default: (options: object) => Promise<Vips> };
  const { Image } = await create({ dynamicLibraries: [] });
  const grey = Image.perlin(width, height, { cell_size: 32 }).linear(100, 128);
  return Image.bandjoin([grey, grey.linear(0.5, 30), grey.linear(-0.5, 200)])
    .cast("uchar")
    .copy({ interpretation: "srgb" })
    .writeToBuffer(suffix, suffix === ".jpg" ? { Q: 85 } : {});
}
