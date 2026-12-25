import { describe, expect, it } from "vitest";
import { isTabWindowUrl } from "./app-url.ts";

describe("isTabWindowUrl", () => {
  it("allows only the page of a window with one tab, with an id", () => {
    expect(isTabWindowUrl("fdash://app/window.html#0b7c")).toBe(true);
    for (const url of [
      "fdash://app/",
      "fdash://app/window.html",
      "fdash://app/window.html?x#1",
      "fdash://other/window.html#1",
      "https://app/window.html#1",
      "about:blank",
      "",
    ]) {
      expect(isTabWindowUrl(url), url).toBe(false);
    }
  });
});
