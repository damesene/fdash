import { describe, expect, it } from "vitest";
import { isPrecompressed } from "./precompressed.ts";

const text = (val: string) => ({ tag: "text", val }) as const;

describe("isPrecompressed", () => {
  it("is true for compressed media and archive extensions in any case", () => {
    for (const name of ["photo.jpg", "IMG_0001.JPEG", "clip.MKV", "song.flac", "backup.tar.gz", "a.zip"]) {
      expect(isPrecompressed(text(name)), name).toBe(true);
    }
  });

  it("is false for text, unknown extensions, names without one and dot files", () => {
    for (const name of ["notes.txt", "data.csv", "image.bmp", "README", ".jpg", "photo.jpg.txt"]) {
      expect(isPrecompressed(text(name)), name).toBe(false);
    }
  });

  it("is false for names that are not UTF-8", () => {
    expect(isPrecompressed({ tag: "bytes", val: "cGhvdG8uanBn" })).toBe(false);
  });
});
