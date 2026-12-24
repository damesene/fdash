import { execFile } from "node:child_process";
import { cp } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { REPOSITORY } from "./target.ts";

const RENDITIONS = join(REPOSITORY, "plugins/renditions");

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

/** Builds the plugin `renditions` that ships with fdash and adds it to the built-in ones, as its release has it. */
export async function addRenditionsPlugin(plugins: string): Promise<void> {
  // Through Node, not pnpm, whose command on Windows is a script `execFile` cannot start.
  const vite = join(REPOSITORY, "node_modules/vite/bin/vite.js");
  await promisify(execFile)(process.execPath, [vite, "build"], { cwd: RENDITIONS, maxBuffer: 16 << 20 });
  for (const part of ["manifest.json", "dist"])
    await cp(join(RENDITIONS, part), join(plugins, "renditions", part), { recursive: true });
}

/** A picture like a photo (Perlin noise). Made with the library the built plugin ships, so build it first. */
export async function makePicture(
  width: number,
  height: number,
  suffix: ".jpg" | ".png",
): Promise<Uint8Array> {
  const module = join(RENDITIONS, "dist/vendor/wasm-vips/vips-node.mjs");
  const { default: create } = (await import(module)) as { default: (options: object) => Promise<Vips> };
  const { Image } = await create({ dynamicLibraries: [] });
  const grey = Image.perlin(width, height, { cell_size: 32 }).linear(100, 128);
  return Image.bandjoin([grey, grey.linear(0.5, 30), grey.linear(-0.5, 200)])
    .cast("uchar")
    .copy({ interpretation: "srgb" })
    .writeToBuffer(suffix, suffix === ".jpg" ? { Q: 85 } : {});
}
