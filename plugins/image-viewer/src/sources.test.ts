import { describe, expect, it } from "vitest";
import {
  browserShows,
  firstSource,
  fittedEdge,
  needsOriginal,
  renditionBytes,
  sourceAfterRendition,
} from "./sources.ts";

const PHOTO = { width: 4000, height: 3000 };
const RENDITION = { url: "https://fdash/api/v1/fs/rendition?token=t", edge: 2048 };

describe("fittedEdge (the size asked for; fdash rounds it up to its rendition sizes)", () => {
  it("is the stage's longer edge in device pixels while the image's size is unknown", () => {
    expect(fittedEdge({ width: 1280, height: 640 }, 1, undefined)).toBe(1280);
    // A phone: 412 CSS pixels at a ratio of 2.625.
    expect(fittedEdge({ width: 412, height: 780 }, 2.625, undefined)).toBe(2048);
  });

  it("is the fitted image's longer edge once its size is known", () => {
    // 4000 x 3000 fitted into 1280 x 640: 853 x 640.
    expect(fittedEdge({ width: 1280, height: 640 }, 1, PHOTO)).toBe(854);
    expect(fittedEdge({ width: 412, height: 780 }, 2.625, PHOTO)).toBe(1082);
    // A small image is never enlarged: its own size.
    expect(fittedEdge({ width: 1280, height: 640 }, 2, { width: 320, height: 200 })).toBe(640);
  });

  it("treats a missing ratio as 1 and never asks for nothing", () => {
    expect(fittedEdge({ width: 0, height: 0 }, 0, undefined)).toBe(1);
  });
});

describe("firstSource", () => {
  const facts = (overrides: Partial<Parameters<typeof firstSource>[0]>) => ({
    name: "photo.jpg",
    bytes: 6_000_000,
    rendition: RENDITION,
    pixelSize: undefined,
    ...overrides,
  });

  it("loads a large image's rendition first", () => {
    expect(firstSource(facts({}))).toBe("rendition");
    expect(firstSource(facts({ pixelSize: PHOTO }))).toBe("rendition");
  });

  it("loads the original when fdash offers no rendition", () => {
    expect(firstSource(facts({ rendition: undefined }))).toBe("original");
  });

  it("loads the original at once when it is not larger than the rendition would be", () => {
    expect(firstSource(facts({ pixelSize: { width: 2048, height: 1000 } }))).toBe("original");
    expect(firstSource(facts({ pixelSize: { width: 2049, height: 1000 } }))).toBe("rendition");
    // Pixel size unknown: by the file's size against a rendition's (2048: about 786 KB).
    expect(renditionBytes(2048)).toBe(786_432);
    expect(firstSource(facts({ bytes: 786_432 }))).toBe("original");
    expect(firstSource(facts({ bytes: 786_433 }))).toBe("rendition");
    expect(firstSource(facts({ bytes: undefined }))).toBe("rendition");
  });

  it("always uses the rendition of a format the browser cannot draw", () => {
    expect(browserShows("IMG_1.HEIC")).toBe(false);
    expect(browserShows("a.JPG")).toBe(true);
    expect(firstSource(facts({ name: "IMG_1.heic", pixelSize: { width: 100, height: 100 } }))).toBe(
      "rendition",
    );
    expect(firstSource(facts({ name: "IMG_1.heic", bytes: 10 }))).toBe("rendition");
  });
});

describe("needsOriginal (zoom past the rendition's resolution)", () => {
  const rendition = { width: 2048, height: 1536 };
  const ask = (scale: number, devicePixelRatio = 1, fitted = false) =>
    needsOriginal({ scale, fitted, devicePixelRatio, source: PHOTO, rendition });

  it("keeps the rendition while it has the pixels drawn", () => {
    // 4000 at 50 % is 2000 device pixels: within 2048.
    expect(ask(0.5)).toBe(false);
    expect(ask(0.512)).toBe(false);
    expect(ask(0.52)).toBe(true);
  });

  it("needs the original at Actual size, and sooner on a dense screen", () => {
    expect(ask(1)).toBe(true);
    // On a phone at 2.625, fitted 412 CSS pixels wide is 1082 device pixels: the rendition is enough.
    expect(ask(0.103, 2.625, true)).toBe(false);
    expect(ask(0.25, 2.625)).toBe(true);
  });

  it("needs it for any zoom past fitting while the source's size is unknown", () => {
    const unknown = (fitted: boolean) =>
      needsOriginal({ scale: 0.3, fitted, devicePixelRatio: 1, source: undefined, rendition });
    expect(unknown(true)).toBe(false);
    expect(unknown(false)).toBe(true);
  });
});

describe("sourceAfterRendition", () => {
  it("is what fdash said, else the rendition's size when it is smaller than its bucket", () => {
    expect(sourceAfterRendition(PHOTO, { width: 2048, height: 1536 }, 2048)).toEqual(PHOTO);
    expect(sourceAfterRendition(undefined, { width: 1600, height: 400 }, 2048)).toEqual({
      width: 1600,
      height: 400,
    });
    expect(sourceAfterRendition(undefined, { width: 2048, height: 1536 }, 2048)).toBeUndefined();
  });
});
