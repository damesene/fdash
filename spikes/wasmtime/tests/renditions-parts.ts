import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { generateBindings } from "../../../apps/plugin-host/src/wasm/bindgen.ts";
import { type CoreModule, webAssembly } from "../../../apps/plugin-host/src/wasm/webassembly.ts";
import type { CallContext } from "../../../packages/plugin-sdk/src/server.ts";
import { pluginError, type RenditionHandler } from "../../../packages/plugin-sdk/src/server.ts";
import type { ImageCodec, Rendered } from "../../../plugins/renditions/src/codec.ts";
import type { ImageFormat, ImageHeader } from "../../../plugins/renditions/src/image-header.ts";
import type { Pixels } from "../../../plugins/renditions/src/pixels.ts";

/**
 * The parts of the renditions plugin in Rust (`../renditions`) behind the names of the JavaScript modules in
 * `plugins/renditions/src`, so that their tests run against it as they are. The file and the codec are the test's.
 */

const COMPONENT = fileURLToPath(
  new URL("../../../.test-tmp/plugin-zip/plugins/renditions-testing/testing.wasm", import.meta.url),
);
const HOST = "fdash:renditions-testing/host";
const PARTS = "fdash:renditions-testing/parts";

interface Made {
  bytes: Uint8Array;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  hash: string;
}
interface Header {
  format: ImageFormat;
  width: number;
  height: number;
  orientation: number;
  thumbnail?: [number, number];
}
interface Decode {
  input: Uint8Array;
  maxEdge: number;
  orientation: number;
  embedded: boolean;
}
interface Parts {
  render(image: number, size: bigint, maxEdge: number, webp: boolean): Promise<Made>;
  sniff(head: Uint8Array): ImageFormat | undefined;
  readHeader(head: Uint8Array): Header | undefined;
  orient(pixels: Pixels, orientation: number): Pixels;
  fit(width: number, height: number, edge: number): [number, number];
  base64(data: Uint8Array): string;
}
type Failure =
  { readonly tag: "unsupported" | "invalid-input"; readonly val: string } | { readonly tag: "source" };

interface Image {
  readonly source: Parameters<RenditionHandler>[0];
  readonly codec: () => Promise<ImageCodec>;
  failure?: unknown;
}

/** The images being rendered, by number. */
const images: Image[] = [];
const imageOf = (number: number): Image => {
  const image = images[number];
  if (image === undefined) throw new Error(`no image ${number}`);
  return image;
};

const host = {
  read: async (number: number, offset: bigint, length: bigint): Promise<Uint8Array> => {
    const image = imageOf(number);
    try {
      return await image.source.read(Number(offset), Number(length));
    } catch (error) {
      image.failure = error;
      throw Object.assign(new Error("the source failed"), { payload: number });
    }
  },
  codec: async (number: number, decode: Decode): Promise<Rendered> => {
    const codec = await imageOf(number).codec();
    const { input, ...request } = decode;
    return codec.render(input, request);
  },
};

const parts = await instantiate();

async function instantiate(): Promise<Parts> {
  const bindings = await generateBindings(await readFile(COMPONENT), {
    imports: [`${HOST}#read`, `${HOST}#codec`],
    exports: [`${PARTS}#render`],
  });
  const modules = new Map<string, CoreModule>();
  for (const [name, bytes] of bindings.coreModules) modules.set(name, await webAssembly.compile(bytes));
  const glue = (await import(
    `data:text/javascript;base64,${Buffer.from(bindings.glue).toString("base64")}`
  )) as {
    instantiate(core: (name: string) => CoreModule | undefined, imports: object): Record<string, unknown>;
  };
  return glue.instantiate((name) => modules.get(name), { [HOST]: host })[PARTS] as Parts;
}

/** The error the JavaScript module would throw. */
function thrown(error: unknown, image: Image): unknown {
  if (typeof error !== "object" || error === null || !("payload" in error)) return error;
  const failure = error.payload as Failure;
  if (failure.tag === "source") return image.failure;
  return pluginError(failure.tag === "unsupported" ? "unsupported" : "invalidInput", failure.val);
}

export const base64 = { base64: (data: Uint8Array) => parts.base64(data) };

export const pixels = {
  orient: (image: Pixels, orientation: number) => parts.orient(image, orientation),
  fitWithin(width: number, height: number, maxEdge: number) {
    const [fitWidth, fitHeight] = parts.fit(width, height, maxEdge);
    return { width: fitWidth, height: fitHeight };
  },
};

export const imageHeader = {
  sniffFormat: (head: Uint8Array) => parts.sniff(head),
  readImageHeader(head: Uint8Array): ImageHeader | undefined {
    const header = parts.readHeader(head);
    if (header === undefined) return undefined;
    const { thumbnail, ...rest } = header;
    if (thumbnail === undefined) return rest;
    return { ...rest, exifThumbnail: { offset: thumbnail[0], length: thumbnail[1] } };
  },
};

export const renderImage = {
  renderImage(codecFor: (ctx: CallContext) => Promise<ImageCodec>): RenditionHandler {
    return async (source, ask, ctx) => {
      const image: Image = { source, codec: () => codecFor(ctx) };
      const number = images.push(image) - 1;
      const webp = ask.formats.includes("webp");
      const made = await parts
        .render(number, BigInt(source.size), ask.maxEdge, webp)
        .catch((error: unknown) => {
          throw thrown(error, image);
        });
      return {
        format: "webp",
        width: made.width,
        height: made.height,
        sourceSize: { width: made.sourceWidth, height: made.sourceHeight },
        placeholder: { format: "thumbhash", value: made.hash },
        bytes: made.bytes,
      };
    };
  },
};
