import { execFile } from "node:child_process";
import { cp } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { REPOSITORY } from "./target.ts";

/** The two forms of the plugin: the one fdash ships, and the one before, kept until both are measured (ADR-0042). */
const FORMS = {
  Rust: { build: "build-plugins.mjs", folder: "plugins/renditions" },
  JavaScript: {
    build: "build-javascript.mjs",
    folder: "node_modules/.cache/fdash-plugins/javascript/renditions",
  },
};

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

/** Builds the plugin `renditions` and adds it to the built-in ones, as its release has it. */
export async function addRenditionsPlugin(plugins: string, form: keyof typeof FORMS): Promise<void> {
  const { build, folder } = FORMS[form];
  const script = join(REPOSITORY, "tooling/rust-plugins", build);
  await promisify(execFile)(process.execPath, [script, "renditions"], { maxBuffer: 16 << 20 });
  for (const part of ["manifest.json", "dist"])
    await cp(join(REPOSITORY, folder, part), join(plugins, "renditions", part), { recursive: true });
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
