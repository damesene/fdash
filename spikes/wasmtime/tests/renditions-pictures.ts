/** Real pictures of every kind the plugin reads, 300 x 200, made with libvips (`wasm-vips`). */
export type Pictures = Readonly<Record<string, Uint8Array>>;

interface Image {
  readonly bandjoin: (bands: readonly unknown[]) => Image;
  readonly cast: (format: string) => Image;
  readonly copy: (options: object) => Image;
  readonly linear: (factor: number, add: number) => Image;
  readonly writeToBuffer: (suffix: string, options?: object) => Uint8Array;
}
interface Vips {
  readonly Image: {
    readonly grey: (width: number, height: number) => Image;
    readonly zone: (width: number, height: number) => Image;
  };
}

const VIPS = "../../../plugins/renditions/node_modules/wasm-vips/lib/vips-node.mjs";

export async function pictures(width = 300, height = 200): Promise<Pictures> {
  const { default: load } = (await import(VIPS)) as { default: (options: object) => Promise<Vips> };
  const { Image } = await load({ dynamicLibraries: [] });
  const band = Image.zone(width, height).linear(90, 128);
  const slope = Image.grey(width, height).linear(255, 0);
  const photo = band.bandjoin([slope, band]).cast("uchar").copy({ interpretation: "srgb" });
  const alpha = photo.bandjoin([slope.cast("uchar")]);
  const write = (image: Image, suffix: string, options: object = {}) =>
    new Uint8Array(image.writeToBuffer(suffix, options));
  return {
    "baseline.jpg": write(photo, ".jpg", { Q: 90 }),
    "progressive.jpg": write(photo, ".jpg", { Q: 90, interlace: true }),
    "rgb.png": write(photo, ".png"),
    "alpha.png": write(alpha, ".png"),
    "interlaced.png": write(photo, ".png", { interlace: true }),
    "lossy.webp": write(photo, ".webp", { Q: 85 }),
    "lossless.webp": write(alpha, ".webp", { lossless: true }),
  };
}
