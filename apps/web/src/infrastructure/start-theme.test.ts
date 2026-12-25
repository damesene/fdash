// @vitest-environment happy-dom

import { beforeEach, describe, expect, it } from "vitest";
import { applyStartTheme, rememberTheme, START_THEME_KEY } from "./start-theme.ts";

const blocked = {
  getItem: () => {
    throw new Error("blocked");
  },
  setItem: () => {
    throw new Error("blocked");
  },
};

describe("the theme a page starts with", () => {
  let root: Element;
  beforeEach(() => {
    window.localStorage.clear();
    root = document.createElement("div");
  });

  it("is the one shown last on this device", () => {
    rememberTheme("dark", document.createElement("div"));
    applyStartTheme(root);
    expect(root.getAttribute("data-theme")).toBe("dark");
  });

  it("is the system's without one, after the setting System, and with a value nobody wrote", () => {
    applyStartTheme(root);
    expect(root.hasAttribute("data-theme")).toBe(false);
    rememberTheme("light", root);
    rememberTheme("system", root);
    expect(root.hasAttribute("data-theme")).toBe(false);
    applyStartTheme(root);
    expect(root.hasAttribute("data-theme")).toBe(false);
    window.localStorage.setItem(START_THEME_KEY, "pink");
    applyStartTheme(root);
    expect(root.hasAttribute("data-theme")).toBe(false);
  });

  it("is still shown when the storage is blocked, only not kept", () => {
    rememberTheme("dark", root, blocked);
    expect(root.getAttribute("data-theme")).toBe("dark");
    const next = document.createElement("div");
    applyStartTheme(next, blocked);
    expect(next.hasAttribute("data-theme")).toBe(false);
  });
});
