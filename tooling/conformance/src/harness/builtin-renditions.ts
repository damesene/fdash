import { loadVips } from "@fdash-app/bench/vips";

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

/** A picture like a photo (Perlin noise). */
export async function makePicture(
  width: number,
  height: number,
  suffix: ".jpg" | ".png",
): Promise<Uint8Array> {
  const { Image } = await loadVips<Vips>();
  const grey = Image.perlin(width, height, { cell_size: 32 }).linear(100, 128);
  return Image.bandjoin([grey, grey.linear(0.5, 30), grey.linear(-0.5, 200)])
    .cast("uchar")
    .copy({ interpretation: "srgb" })
    .writeToBuffer(suffix, suffix === ".jpg" ? { Q: 85 } : {});
}
