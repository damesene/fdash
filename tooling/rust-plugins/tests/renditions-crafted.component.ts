import { Buffer } from "node:buffer";
import { crc32, deflateSync } from "node:zlib";
import { createPluginHarness, type PluginHarness } from "@fdash-app/plugin-sdk/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { jpeg } from "../../../plugins/renditions/src/test-images.ts";
import { fail } from "./bounded-streams.ts";
import { componentPlugin } from "./component-plugin.ts";
import { type Image, loadVips, type Pictures, pictures } from "./renditions-pictures.ts";
import { endProcesses } from "./server-process.ts";

/** Pictures made to bring the plugin down, and kinds that `renditions-damaged` has not. */

/** A PNG of zeros with 16 bits and alpha: a small file, whatever its size. */
function png(width: number, height: number): Uint8Array {
  const chunk = (name: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(name, "latin1"), data]);
    const [length, check] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    check.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, check]);
  };
  const header = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 16, 6, 0, 0, 0]);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  const pixels = deflateSync(Buffer.alloc((1 + width * 8) * height));
  const signature = Buffer.from("\x89PNG\r\n\x1a\n", "latin1");
  return Buffer.concat([
    signature,
    chunk("IHDR", header),
    chunk("IDAT", pixels),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const at = (bytes: Uint8Array, wanted: readonly number[]) => {
  const found = Buffer.from(bytes).indexOf(Buffer.from(wanted));
  return found >= 0 ? found : fail(`no ${wanted.join(" ")}`);
};

/**
 * The marker `FF 00` is a segment for our header reader, which takes the next marker for its length and finds a
 * picture of 64 x 48 behind it. The decoder skips `FF 00` and reads the first one, of 16384 x 16384.
 */
function twoSizes(progressive: Uint8Array): Uint8Array {
  const large = Uint8Array.from(progressive);
  const size = at(large, [0xff, 0xc2]) + 5;
  large.set([0x40, 0, 0x40, 0], size);
  const jump = 4 + ((large[2] ?? 0) << 8) + (large[3] ?? 0);
  const file = new Uint8Array(jump + 100);
  file.set([0xff, 0xd8, 0xff, 0]);
  file.set(large.subarray(2, jump - 2), 4);
  file.set(jpeg(64, 48).subarray(2), jump);
  return file;
}

describe("the renditions plugin", { timeout: 60_000 }, () => {
  let vips: Awaited<ReturnType<typeof loadVips>>;
  let made: Pictures;
  let plugin: PluginHarness;
  beforeAll(async () => {
    vips = await loadVips();
    made = await pictures();
    plugin = createPluginHarness(componentPlugin("renditions"), { capabilities: ["renditions"] });
    await plugin.hello();
  });
  afterAll(endProcesses);

  const picture = (name: string) => made[name] ?? fail(name);
  const render = (bytes: Uint8Array, maxEdge = 64) => plugin.render("image", bytes, { maxEdge });
  /** The rendition as it looks, and what the plugin says of it. */
  async function drawn(bytes: Uint8Array, maxEdge?: number): Promise<{ image: Image; size: unknown }> {
    const { bytes: webp, sourceSize } = await render(bytes, maxEdge);
    return { image: vips.newFromBuffer(webp), size: sourceSize };
  }

  it("refuses a JPEG in which its decoder finds a larger picture than was checked", async () => {
    await expect(render(twoSizes(picture("progressive.jpg")))).rejects.toMatchObject({
      code: "invalidInput",
    });
  });

  it("refuses a picture with an enormous row, and one the core would refuse the size of", async () => {
    for (const bytes of [png(24_000_000, 1), png(70_000, 300)])
      await expect(render(bytes)).rejects.toMatchObject({ code: "unsupported" });
    expect((await drawn(png(65_535, 2))).image.width).toBe(64);
  });

  it("draws a panorama that is wider than 16,384", async () => {
    const wide = vips.grey(20_000, 1_200).linear(255, 0).cast("uchar");
    const { image, size } = await drawn(wide.writeToBuffer(".jpg"), 256);
    expect([image.width, image.height]).toEqual([256, 15]);
    expect(size).toEqual({ width: 20_000, height: 1_200 });
  });

  it("draws an interlaced PNG that is cut", async () => {
    const whole = picture("interlaced.png");
    const [all, half] = [await drawn(whole), await drawn(whole.subarray(0, whole.length / 2))];
    // The green of the picture grows from left to right. The passes that came show it everywhere.
    for (const [x, y] of [
      [8, 5],
      [32, 21],
      [56, 38],
    ] as const) {
      const [expected, found] = [all, half].map(({ image }) => image.getpoint(x, y)[1] ?? Number.NaN);
      expect(Math.abs((found ?? 0) - (expected ?? 0)), `${x}, ${y}`).toBeLessThan(24);
    }
  });

  it.each([".jpg", ".png", ".webp"])("turns a %s upright", async (suffix) => {
    const image = vips.newFromBuffer(picture("rgb.png")).copy({});
    image.setInt("orientation", 6);
    const { image: turned, size } = await drawn(image.writeToBuffer(suffix));
    expect([turned.width, turned.height]).toEqual([43, 64]);
    expect(size).toEqual({ width: 200, height: 300 });
    // The picture's green grows to the right, so a quarter turn to the right makes it grow downwards.
    expect(turned.getpoint(20, 5)[1]).toBeLessThan(60);
    expect(turned.getpoint(20, 58)[1]).toBeGreaterThan(195);
  });

  it("draws the inks of a CMYK picture as their colours, and refuses one that may have them inverted", async () => {
    const plane = (ink: number) => vips.grey(120, 80).linear(0, ink);
    const inks = async (...[cyan, magenta, yellow, black]: [number, number, number, number]) => {
      const image = plane(cyan)
        .bandjoin([plane(magenta), plane(yellow), plane(black)])
        .cast("uchar");
      const bytes = image.copy({ interpretation: "cmyk" }).writeToBuffer(".jpg", { Q: 95 });
      return { bytes, colour: (await drawn(bytes)).image.getpoint(30, 20) };
    };
    const near = (colour: readonly number[], expected: readonly number[]) => {
      for (const [index, value] of expected.entries())
        expect(Math.abs((colour[index] ?? Number.NaN) - value), colour.join(" ")).toBeLessThan(12);
    };
    const red = await inks(0, 255, 255, 0);
    near(red.colour, [255, 0, 0]);
    near((await inks(255, 0, 0, 0)).colour, [0, 255, 255]);
    near((await inks(0, 0, 0, 128)).colour, [127, 127, 127]);
    const unmarked = Uint8Array.from(red.bytes);
    unmarked[at(unmarked, [0xff, 0xee]) + 4] = 0;
    await expect(render(unmarked)).rejects.toMatchObject({ code: "invalidInput" });
  });
});
