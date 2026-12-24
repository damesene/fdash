import { access, mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { removePath } from "./fixtures.ts";

/**
 * Pictures for the thumbnail scenario, made once per run by the libvips the renditions plugin
 * brings (`wasm-vips`), so the suite needs no image library of its own: a smooth background with
 * noise over it, which costs a decoder about what a photo does.
 */
const VIPS = "plugins/renditions/dist/vendor/wasm-vips/vips-node.mjs";

/** The part of `wasm-vips` used here. */
interface VipsImage {
  linear(factor: number, offset: number): VipsImage;
  add(other: VipsImage): VipsImage;
  bandjoin(others: VipsImage[]): VipsImage;
  cast(format: string): VipsImage;
  copy(options: { interpretation: string }): VipsImage;
  thumbnailImage(width: number): VipsImage;
  copyMemory(): VipsImage;
  writeToBuffer(suffix: string, options?: Record<string, unknown>): Uint8Array;
  delete(): void;
}

interface Vips {
  Image: {
    gaussnoise(
      width: number,
      height: number,
      options: { sigma: number; mean: number; seed: number },
    ): VipsImage;
    grey(width: number, height: number): VipsImage;
  };
  shutdown(): void;
}

const vipsFile = (repo: string): string => join(repo, VIPS);

/** Whether the plugin is built: without it there are neither pictures nor thumbnails. */
export const canMakePhotos = (repo: string): Promise<boolean> =>
  access(vipsFile(repo)).then(
    () => true,
    () => false,
  );

/** What one run asks for. `scale` divides the sizes, for the smoke run. */
export interface PhotoFolder {
  /** Photos of 12 megapixels without a thumbnail; as many of a camera with one, and half as many PNG and WebP. */
  readonly photos: number;
  readonly scale: number;
}

export async function writePhotos(repo: string, dir: string, { photos, scale }: PhotoFolder): Promise<void> {
  if ((await readdir(dir).catch(() => [])).length > 0) return;
  await mkdir(dir, { recursive: true });
  const { default: load } = (await import(pathToFileURL(vipsFile(repo)).href)) as {
    default: (config: { dynamicLibraries: string[] }) => Promise<Vips>;
  };
  const vips = await load({ dynamicLibraries: [] });
  try {
    const picture = (width: number, height: number, seed: number) =>
      drawn(vips, Math.round(width / scale), Math.round(height / scale), seed);
    for (let index = 0; index < photos; index += 1) {
      const photo = picture(4000, 3000, index);
      const jpeg = photo.writeToBuffer(".jpg", { Q: 88 });
      const thumbnail = photo.thumbnailImage(160).writeToBuffer(".jpg", { Q: 75 });
      await writeFile(join(dir, `photo-${index}.jpg`), jpeg);
      await writeFile(join(dir, `camera-${index}.jpg`), withThumbnail(jpeg, thumbnail));
      photo.delete();
    }
    for (let index = 0; index < Math.ceil(photos / 2); index += 1) {
      const screen = picture(2560, 1440, 100 + index);
      await writeFile(join(dir, `screen-${index}.png`), screen.writeToBuffer(".png"));
      await writeFile(join(dir, `web-${index}.webp`), screen.writeToBuffer(".webp", { Q: 80 }));
      screen.delete();
    }
    // The largest the plugin takes: 24 megapixels.
    const large = picture(6000, 4000, 200);
    await writeFile(join(dir, "large.jpg"), large.writeToBuffer(".jpg", { Q: 88 }));
    large.delete();
  } catch (error) {
    await removePath(dir);
    throw error;
  } finally {
    vips.shutdown();
  }
}

function drawn(vips: Vips, width: number, height: number, seed: number): VipsImage {
  const base = vips.Image.grey(width, height).linear(150, 40);
  const band = (offset: number) =>
    base.add(vips.Image.gaussnoise(width, height, { mean: offset, sigma: 9, seed: seed * 3 + offset }));
  return band(0)
    .bandjoin([band(20), band(40)])
    .cast("uchar")
    .copy({ interpretation: "srgb" })
    .copyMemory();
}

/** The JPEG with an EXIF block that holds `thumbnail`, as cameras write it (IFD1, tags 0x0201 and 0x0202). */
function withThumbnail(jpeg: Uint8Array, thumbnail: Uint8Array): Buffer {
  // TIFF header, an empty IFD0, IFD1 with two entries.
  const directories = Buffer.alloc(8 + 6 + 30);
  directories.write("II", 0, "latin1");
  directories.writeUInt16LE(42, 2);
  directories.writeUInt32LE(8, 4);
  directories.writeUInt32LE(14, 10);
  directories.writeUInt16LE(2, 14);
  for (const [at, tag, value] of [
    [16, 0x0201, directories.length],
    [28, 0x0202, thumbnail.length],
  ] as const) {
    directories.writeUInt16LE(tag, at);
    directories.writeUInt16LE(4, at + 2);
    directories.writeUInt32LE(1, at + 4);
    directories.writeUInt32LE(value, at + 8);
  }
  const body = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), directories, thumbnail]);
  const marker = Buffer.from([0xff, 0xe1, 0, 0]);
  marker.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), marker, body, jpeg.subarray(2)]);
}
