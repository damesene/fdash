import { describe, expect, it } from "vitest";
import { MAX_SVG_ICON_BYTES, sanitizeSvgIcon } from "./svg-icon.ts";

const bytes = (text: string) => new TextEncoder().encode(text);
const sanitize = (text: string) => sanitizeSvgIcon(bytes(text));

describe("sanitizeSvgIcon", () => {
  it("keeps shapes and presentation attributes, rebuilt in a canonical form", () => {
    const icon = `<?xml version="1.0" encoding="UTF-8"?>
      <!-- a box -->
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill='none' stroke="currentColor">
        <path d="M3 7l9-4 9 4v10l-9 4-9-4z" stroke-linejoin="round"/>
        <g transform="translate(1 1)"><circle cx="12" cy="12" r="2"></circle></g>
      </svg>`;
    expect(sanitize(icon)).toEqual({
      ok: true,
      svg:
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor">' +
        '<path d="M3 7l9-4 9 4v10l-9 4-9-4z" stroke-linejoin="round"/>' +
        '<g transform="translate(1 1)"><circle cx="12" cy="12" r="2"></circle></g></svg>',
    });
  });

  it("adds the SVG namespace a mask image needs", () => {
    expect(sanitize('<svg viewBox="0 0 1 1"><rect width="1" height="1"/></svg>')).toEqual({
      ok: true,
      svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>',
    });
  });

  it.each([
    ["<svg><script>alert(1)</script></svg>", "uses the element <script>"],
    ['<svg onload="alert(1)"></svg>', "uses the attribute onload on <svg>"],
    ['<svg><a href="https://x"><path d="M0 0"/></a></svg>', "uses the element <a>"],
    ['<svg><image href="https://x/a.png"/></svg>', "uses the element <image>"],
    ['<svg><use href="#a"/></svg>', "uses the element <use>"],
    ["<svg><foreignObject></foreignObject></svg>", "uses the element <foreignObject>"],
    ["<svg><style>path{}</style></svg>", "uses the element <style>"],
    ['<svg><path style="fill:red" d="M0 0"/></svg>', "uses the attribute style on <path>"],
    ['<svg><path fill="url(#g)" d="M0 0"/></svg>', "has an unsafe value in fill on <path>"],
    ['<svg><path fill="javascript:alert(1)" d="M0 0"/></svg>', "has an unsafe value in fill on <path>"],
    ['<svg><path d="M0 0&#x3c;"/></svg>', "has an unsafe value in d on <path>"],
    [
      '<svg xmlns:xlink="http://www.w3.org/1999/xlink"></svg>',
      "contains markup that is not a plain element (DOCTYPE, CDATA, instructions)",
    ],
    ['<svg xmlns="http://example.com/other"></svg>', "declares another namespace"],
    [
      '<!DOCTYPE svg [<!ENTITY x "y">]><svg></svg>',
      "contains markup that is not a plain element (DOCTYPE, CDATA, instructions)",
    ],
    [
      "<svg><![CDATA[x]]></svg>",
      "contains markup that is not a plain element (DOCTYPE, CDATA, instructions)",
    ],
    ["<svg>text</svg>", "contains text; only shapes are allowed"],
    ["<path d='M0 0'/>", "does not start with <svg>"],
    ["<svg><g></svg>", "closes <svg> that is not open"],
    ["<svg><g>", "does not close <g>"],
    ["<svg></svg><svg></svg>", "has content after the root element"],
    ["", "is empty"],
  ])("refuses %s", (text, reason) => {
    expect(sanitize(text)).toEqual({ ok: false, reason });
  });

  it("refuses files that are too large or not UTF-8", () => {
    const large = `<svg>${"<g></g>".repeat(MAX_SVG_ICON_BYTES / 7 + 1)}</svg>`;
    expect(sanitize(large)).toEqual({ ok: false, reason: `is larger than ${MAX_SVG_ICON_BYTES} bytes` });
    expect(sanitizeSvgIcon(new Uint8Array([0x3c, 0xff, 0x3e]))).toEqual({
      ok: false,
      reason: "is not UTF-8 text",
    });
  });
});
