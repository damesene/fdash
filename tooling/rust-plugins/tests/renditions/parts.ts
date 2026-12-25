import { pluginError, type RenditionHandler } from "@fdash-app/plugin-sdk/server";
import { PartsError, partsModule } from "../parts-module.ts";

/** The parts of the renditions plugin in Rust (its feature `testing`). The file and the codec are the test's. */

/** RGBA pixels, 4 bytes each, row by row. */
export interface Pixels {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

/** An encoded rendition and a tiny copy of it for the ThumbHash. */
interface Rendered {
  readonly bytes: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly small: Pixels;
}

export interface CodecRequest {
  readonly maxEdge: number;
  readonly orientation: number;
  /** The input is the photo's EXIF thumbnail. */
  readonly embedded: boolean;
}
export type ImageCodec = (input: Uint8Array, request: CodecRequest) => Promise<Rendered>;

export interface ImageHeader {
  readonly format: "jpeg" | "png" | "webp";
  readonly width: number;
  readonly height: number;
  readonly orientation: number;
  readonly exifThumbnail?: { readonly offset: number; readonly length: number };
}

interface Made {
  readonly bytes: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly hash: string;
}
type Failure =
  { readonly tag: "unsupported" | "invalid-input"; readonly val: string } | { readonly tag: "source" };

interface Image {
  readonly source: Parameters<RenditionHandler>[0];
  readonly codec: ImageCodec;
  failure?: unknown;
}

/** The images being rendered, by number. */
const images: Image[] = [];
const imageOf = (number: number): Image => {
  const image = images[number];
  if (image === undefined) throw new Error(`no image ${number}`);
  return image;
};

const parts = await partsModule("renditions-testing", {
  async read(number: number, offset: number, length: number) {
    const image = imageOf(number);
    try {
      return await image.source.read(offset, length);
    } catch (error) {
      image.failure = error;
      throw error;
    }
  },
  codec: (number: number, { input, ...request }: CodecRequest & { readonly input: Uint8Array }) =>
    imageOf(number).codec(input, request),
});

/** The error the plugin answers, or the one the test's read threw. */
function thrown(error: unknown, image: Image): unknown {
  if (!(error instanceof PartsError)) return error;
  const failure = error.failure as Failure;
  if (failure.tag === "source") return image.failure;
  return pluginError(failure.tag === "unsupported" ? "unsupported" : "invalidInput", failure.val);
}

export const base64 = (data: Uint8Array) => parts.call("base64", data) as string;

export const orient = (image: Pixels, orientation: number) =>
  parts.call("orient", image, orientation) as Pixels;

export function fitWithin(width: number, height: number, maxEdge: number) {
  const [fitWidth, fitHeight] = parts.call("fit", width, height, maxEdge) as [number, number];
  return { width: fitWidth, height: fitHeight };
}

export const sniffFormat = (head: Uint8Array) =>
  parts.call("sniff", head) as ImageHeader["format"] | undefined;

export function readImageHeader(head: Uint8Array): ImageHeader | undefined {
  const header = parts.call("readHeader", head) as
    | (Omit<ImageHeader, "exifThumbnail"> & { readonly thumbnail?: [number, number] })
    | undefined;
  if (header === undefined) return undefined;
  const { thumbnail, ...rest } = header;
  if (thumbnail === undefined) return rest;
  return { ...rest, exifThumbnail: { offset: thumbnail[0], length: thumbnail[1] } };
}

export function renderImage(codec: ImageCodec): RenditionHandler {
  return async (source, ask) => {
    const image: Image = { source, codec };
    const number = images.push(image) - 1;
    const webp = ask.formats.includes("webp");
    const made = (await parts
      .wait("render", number, source.size, ask.maxEdge, webp)
      .catch((error: unknown) => {
        throw thrown(error, image);
      })) as Made;
    return {
      format: "webp",
      width: made.width,
      height: made.height,
      sourceSize: { width: made.sourceWidth, height: made.sourceHeight },
      placeholder: { format: "thumbhash", value: made.hash },
      bytes: made.bytes,
    };
  };
}
