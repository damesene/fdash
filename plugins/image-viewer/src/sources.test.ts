import { describe, expect, it } from "vitest";
import {
  askAgain,
  browserShows,
  firstSource,
  fittedSize,
  LEVEL_EDGES,
  neededEdge,
  renditionBytes,
  type SizeLevel,
  sizeSettings,
  sourceAfterRendition,
  upgradeFor,
} from "./sources.ts";
import type { Size } from "./zoom.ts";

const PHOTO = { width: 4000, height: 3000 };
const RENDITION = { url: "https://fdash/api/v1/fs/rendition?token=t", edge: 2048 };

const PORTRAIT = { width: 3000, height: 4000 };
const DESKTOP = { width: 1280, height: 720 };
const PHONE = { width: 412, height: 839 };
const PHONE_RATIO = 2.625;

describe("the size setting (levels, mapped to rendition sizes in one table)", () => {
  it("maps the levels to fdash's rendition sizes", () => {
    expect(LEVEL_EDGES).toEqual({ small: 512, medium: 1024, large: 2048 });
  });

  it("reads the stored level, an unknown or absent one as auto, and the device", () => {
    expect(sizeSettings(undefined, "computer")).toEqual({ level: "auto", isPhone: false });
    expect(sizeSettings({ imageSize: "large" }, "phone")).toEqual({ level: "large", isPhone: true });
    for (const imageSize of ["1024", 3]) {
      expect(sizeSettings({ imageSize }, "watch")).toEqual({ level: "auto", isPhone: false });
    }
  });

  const on = (level: SizeLevel, isPhone: boolean, stage: Size, ratio: number, source: Size | undefined) =>
    fittedSize({ level, isPhone }, stage, ratio, source);

  it("uses the level on every device", () => {
    for (const isPhone of [true, false]) {
      for (const source of [PHOTO, PORTRAIT, undefined]) {
        expect(on("small", isPhone, PHONE, PHONE_RATIO, source)).toBe(512);
        expect(on("medium", isPhone, DESKTOP, 1, source)).toBe(1024);
        expect(on("large", isPhone, PHONE, PHONE_RATIO, source)).toBe(2048);
      }
    }
  });

  it("asks with auto at most 1024 on a phone (the landscape photo's 824 becomes 1024 too)", () => {
    expect(on("auto", true, PHONE, PHONE_RATIO, PHOTO)).toBe(824);
    expect(on("auto", true, PHONE, PHONE_RATIO, PORTRAIT)).toBe(1024);
    expect(on("auto", true, PHONE, PHONE_RATIO, undefined)).toBe(1024);
  });

  it("fits the source in the stage with auto elsewhere, also in a small panel", () => {
    // A 4:3 photo in 1280 x 720 is drawn 960 x 720: fdash makes 1024 for it, not 2048.
    expect(on("auto", false, DESKTOP, 1, PHOTO)).toBe(960);
    expect(on("auto", false, DESKTOP, 1, undefined)).toBe(1280);
    expect(on("auto", false, { width: 900, height: 700 }, 2, PHOTO)).toBe(1800);
  });
});

describe("askAgain (the first answer came before the source's size was known)", () => {
  const offer = (edge: number) => ({ url: "u", edge, pixelSize: PHOTO });

  it("asks again for a smaller bucket at half the answered size or less", () => {
    expect(askAgain(960, offer(2048))).toBe(true);
    expect(askAgain(1024, offer(2048))).toBe(true);
    expect(askAgain(1100, offer(2048))).toBe(false);
  });

  it("asks again for a larger one when the source has more pixels than the answer", () => {
    expect(askAgain(2048, offer(1024))).toBe(true);
    expect(askAgain(2048, { url: "u", edge: 1024, pixelSize: { width: 1000, height: 800 } })).toBe(false);
    expect(askAgain(512, { edge: 1024 })).toBe(false);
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

describe("zoom steps through the renditions, then the original", () => {
  /** The next load of a photo drawn from `rendition` at `scale` on a desktop (ratio 1). */
  const next = (scale: number, rendition: number, actual = false) => {
    const needed = neededEdge({ scale, fitted: undefined, devicePixelRatio: 1, source: PHOTO });
    return upgradeFor({ needed, rendition: { width: rendition, height: (rendition * 3) / 4 }, actual });
  };

  it("keeps the rendition while it has the pixels drawn, then asks a larger one", () => {
    // 4000 at 25 % is 1000 device pixels: within 1024.
    expect(next(0.25, 1024)).toBe("keep");
    expect(next(0.3, 1024)).toBe("larger");
    expect(next(0.5, 2048)).toBe("keep");
    // Past 2048 a larger one is asked; fdash has none, so the viewer loads the original.
    expect(next(0.6, 2048)).toBe("larger");
  });

  it("loads the original at once at Actual size", () => {
    expect(next(1, 1024, true)).toBe("original");
  });

  it("needs the fitted size while fitted, and the largest while the source's size is unknown", () => {
    expect(neededEdge({ scale: 0.1, fitted: 1024, devicePixelRatio: PHONE_RATIO, source: PHOTO })).toBe(1024);
    expect(neededEdge({ scale: 0.3, fitted: undefined, devicePixelRatio: 1, source: undefined })).toBe(
      16_384,
    );
    // A dense phone counts 2 device pixels per CSS pixel: 4000 at 25 % is 2000.
    expect(neededEdge({ scale: 0.25, fitted: undefined, devicePixelRatio: PHONE_RATIO, source: PHOTO })).toBe(
      2000,
    );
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
