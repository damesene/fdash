import { definePlugin } from "@fdash-app/plugin-sdk/server";
import { createPluginHarness } from "@fdash-app/plugin-sdk/testing";
import { describe, expect, it } from "vitest";
import { type CodecRequest, type ImageCodec, readImageHeader, renderImage } from "./parts.ts";
import { exif, jpeg, png } from "./test-images.ts";

interface Seen extends CodecRequest {
  readonly input: { width: number; height: number } | undefined;
}

/** A codec that records what it was given and answers a fixed small image. */
function fakeCodec(seen: Seen[]): ImageCodec {
  return async (input, request) => {
    const header = readImageHeader(input);
    seen.push({ input: header && { width: header.width, height: header.height }, ...request });
    return {
      bytes: Uint8Array.from([1, 2, 3]),
      width: 4,
      height: 3,
      small: { width: 4, height: 3, data: new Uint8Array(48).fill(200) },
    };
  };
}

function harness() {
  const seen: Seen[] = [];
  const plugin = definePlugin({ renditions: { image: renderImage(fakeCodec(seen)) } });
  return { h: createPluginHarness(plugin, { capabilities: ["renditions"], chunkSize: 1024 }), seen };
}

describe("the image rendition", () => {
  it("renders the whole image as WebP with a ThumbHash placeholder", async () => {
    const { h, seen } = harness();
    await h.hello();
    const made = await h.render("image", png(800, 600), { maxEdge: 256 });
    expect(made).toMatchObject({
      format: "webp",
      width: 4,
      height: 3,
      sourceSize: { width: 800, height: 600 },
      bytes: Uint8Array.from([1, 2, 3]),
    });
    expect(made.placeholder?.format).toBe("thumbhash");
    expect(made.placeholder?.value).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(seen).toEqual([
      { input: { width: 800, height: 600 }, maxEdge: 256, orientation: 1, embedded: false },
    ]);
  });

  it("uses a camera's EXIF thumbnail when it is large enough and has the photo's shape", async () => {
    const { h, seen } = harness();
    await h.hello();
    const photo = (thumbnail: Uint8Array) => {
      const head = jpeg(4000, 3000, [exif(6, thumbnail)]);
      // The pixels after the header, so the whole file is larger than the first read.
      const file = new Uint8Array(200_000);
      file.set(head);
      return file;
    };
    const fromThumbnail = await h.render("image", photo(jpeg(160, 120)), { maxEdge: 128 });
    // Orientation 6 turns the photo a quarter: upright it is 3000 wide.
    expect(fromThumbnail.sourceSize).toEqual({ width: 3000, height: 4000 });
    await h.render("image", photo(jpeg(160, 120)), { maxEdge: 256 });
    await h.render("image", photo(jpeg(160, 90)), { maxEdge: 128 });
    expect(seen).toEqual([
      { input: { width: 160, height: 120 }, maxEdge: 128, orientation: 6, embedded: true },
      { input: { width: 4000, height: 3000 }, maxEdge: 256, orientation: 6, embedded: false },
      { input: { width: 4000, height: 3000 }, maxEdge: 128, orientation: 6, embedded: false },
    ]);
  });

  it("never decodes an EXIF thumbnail or a photo whose header claims more than 24 megapixels", async () => {
    const { h, seen } = harness();
    await h.hello();
    const code = (promise: Promise<unknown>) =>
      promise.then(
        () => "ok",
        (error: { code?: string }) => error.code,
      );
    // Both the photo and its thumbnail forged to 65535 x 65535: no decoder may see either.
    const forged = jpeg(65535, 65535, [exif(1, jpeg(65535, 65535))]);
    expect(await code(h.render("image", forged, { maxEdge: 128 }))).toBe("unsupported");
    // A thumbnail just over the cap in the photo's shape is not used; the photo is decoded instead.
    await h.render("image", jpeg(4000, 3000, [exif(1, jpeg(6000, 4500))]), { maxEdge: 128 });
    // A real large sensor (61 MP) keeps its rendition from a thumbnail within the cap.
    await h.render("image", jpeg(9504, 6336, [exif(1, jpeg(1620, 1080))]), { maxEdge: 256 });
    expect(seen.map(({ input, embedded }) => ({ input, embedded }))).toEqual([
      { input: { width: 4000, height: 3000 }, embedded: false },
      { input: { width: 1620, height: 1080 }, embedded: true },
    ]);
  });

  it("refuses what it cannot or must not decode, as failures fdash remembers", async () => {
    const { h, seen } = harness();
    await h.hello();
    const code = (promise: Promise<unknown>) =>
      promise.then(
        () => "ok",
        (error: { code?: string }) => error.code,
      );
    expect(await code(h.render("image", Uint8Array.from([0x47, 0x49, 0x46, 0x38])))).toBe("invalidInput");
    expect(await code(h.render("image", png(6000, 5000)))).toBe("unsupported");
    expect(await code(h.render("image", png(10, 10), { formats: ["jpeg"] }))).toBe("unsupported");
    expect(seen).toEqual([]);
  });
});
