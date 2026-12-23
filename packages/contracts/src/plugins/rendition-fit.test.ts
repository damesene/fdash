import { describe, expect, it } from "vitest";
import { defaultFittedEdge, fittedEdge, isSmallStage, preloadedRenditionFits } from "./rendition-fit.ts";

const LANDSCAPE = { width: 4000, height: 3000 };
const PORTRAIT = { width: 3000, height: 4000 };
const DESKTOP = { width: 1280, height: 720 };
const PHONE = { width: 412, height: 839 };

describe("the fitted rendition size (one rule for fdash's host and the image viewer)", () => {
  it("fits the source when its size is known, the stage's longer edge when not", () => {
    // A 4:3 photo in a 1280 x 720 stage is drawn 960 x 720.
    expect(fittedEdge(DESKTOP, 1, LANDSCAPE)).toBe(960);
    expect(fittedEdge(DESKTOP, 1, PORTRAIT)).toBe(720);
    expect(fittedEdge(DESKTOP, 1, undefined)).toBe(1280);
    // A small image is never enlarged: its own size at the ratio.
    expect(fittedEdge(DESKTOP, 2, { width: 320, height: 200 })).toBe(640);
    expect(fittedEdge({ width: 0, height: 0 }, 0, undefined)).toBe(1);
  });

  it("counts at most 2 device pixels per CSS pixel", () => {
    // A phone at 2.625: the landscape photo is drawn 412 CSS pixels wide, 824 at ratio 2.
    expect(fittedEdge(PHONE, 2.625, LANDSCAPE)).toBe(824);
    // Portrait: 412 x 549 CSS pixels, 1099 at ratio 2 (never 2.625).
    expect(fittedEdge(PHONE, 2.625, PORTRAIT)).toBe(1099);
  });

  it("is auto: 1024 on a phone, 1024 for 4:3 on 1280 x 720, 2048 on 2560 x 1440 or at ratio 2", () => {
    // fdash rounds the edge up to its sizes (128 to 2048); the edges below are what it is asked.
    expect(defaultFittedEdge(PHONE, 2.625, LANDSCAPE)).toBe(824); // bucket 1024
    expect(defaultFittedEdge(PHONE, 2.625, PORTRAIT)).toBe(1024);
    expect(defaultFittedEdge(DESKTOP, 1, LANDSCAPE)).toBe(960); // bucket 1024
    expect(defaultFittedEdge({ width: 2560, height: 1440 }, 1, LANDSCAPE)).toBe(1920); // bucket 2048
    expect(defaultFittedEdge(DESKTOP, 2, LANDSCAPE)).toBe(1920); // bucket 2048
  });

  it("asks a phone-sized stage at most 1024, landscape or portrait", () => {
    expect(isSmallStage(PHONE)).toBe(true);
    expect(isSmallStage(DESKTOP)).toBe(false);
    expect(defaultFittedEdge(PHONE, 2.625, LANDSCAPE)).toBe(824);
    expect(defaultFittedEdge(PHONE, 2.625, PORTRAIT)).toBe(1024);
    expect(defaultFittedEdge(PHONE, 2.625, undefined)).toBe(1024);
    expect(defaultFittedEdge(DESKTOP, 1, LANDSCAPE)).toBe(960);
  });
});

describe("preloadedRenditionFits", () => {
  it("answers the page's first ask when it covers it, has the source's size, or there is none", () => {
    expect(preloadedRenditionFits({ url: "u", edge: 2048 }, 1280)).toBe(true);
    expect(preloadedRenditionFits({ url: "u", edge: 1024 }, 1280)).toBe(false);
    expect(preloadedRenditionFits({ url: "u", edge: 1024, pixelSize: LANDSCAPE }, 1280)).toBe(true);
    expect(preloadedRenditionFits({}, 4000)).toBe(true);
  });
});
