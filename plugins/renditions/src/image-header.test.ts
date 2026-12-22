import { describe, expect, it } from "vitest";
import { readImageHeader, sniffFormat } from "./image-header.ts";
import { exif, jpeg, png, webp } from "./test-images.ts";

describe("readImageHeader", () => {
  it("reads the size of PNG and of the three kinds of WebP", () => {
    expect(readImageHeader(png(640, 480))).toEqual({
      format: "png",
      width: 640,
      height: 480,
      orientation: 1,
    });
    for (const chunk of ["VP8 ", "VP8L", "VP8X"] as const) {
      expect(readImageHeader(webp(chunk, 1000, 700)), chunk).toMatchObject({
        format: "webp",
        width: 1000,
        height: 700,
      });
    }
  });

  it("reads a JPEG's size, EXIF orientation and the place of its EXIF thumbnail", () => {
    const thumbnail = jpeg(160, 120);
    const file = jpeg(4000, 3000, [exif(6, thumbnail)]);
    const header = readImageHeader(file);
    expect(header).toMatchObject({ format: "jpeg", width: 4000, height: 3000, orientation: 6 });
    const at = header?.exifThumbnail ?? { offset: 0, length: 0 };
    expect(readImageHeader(file.subarray(at.offset, at.offset + at.length))).toMatchObject({
      width: 160,
      height: 120,
    });
    expect(readImageHeader(jpeg(10, 20, [exif(3)]))).toEqual({
      format: "jpeg",
      width: 10,
      height: 20,
      orientation: 3,
    });
  });

  it("rejects unknown, cut and zero-sized images, and ignores a bad orientation or thumbnail", () => {
    expect(sniffFormat(Uint8Array.from([0x47, 0x49, 0x46]))).toBeUndefined();
    expect(readImageHeader(jpeg(100, 100).subarray(0, 6))).toBeUndefined();
    expect(readImageHeader(png(0, 10))).toBeUndefined();
    expect(readImageHeader(jpeg(10, 10, [exif(42)]))?.orientation).toBe(1);
    // A thumbnail length that runs past its segment is not offered.
    const body = exif(1, jpeg(8, 8));
    body.splice(body.length - 20, 20);
    expect(readImageHeader(jpeg(10, 10, [body]))?.exifThumbnail).toBeUndefined();
  });
});
