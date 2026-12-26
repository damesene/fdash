// @vitest-environment happy-dom

import { USER_SETTINGS_DEFAULTS } from "@fdash-app/contracts";
import { type DeviceScreen, encodeSettingsCopy, type ThemeSetting } from "@fdash-app/web-core";
import { beforeEach, describe, expect, it } from "vitest";
import { localSettingsCopy, SETTINGS_COPY_KEY } from "./local-settings-copy.ts";
import { applyStartTheme, showTheme } from "./start-theme.ts";

const computer: DeviceScreen = { touch: false, width: 1920, height: 1080 };
const phone: DeviceScreen = { touch: true, width: 390, height: 844 };
const copyWith = (theme: ThemeSetting, onPhone?: ThemeSetting) =>
  encodeSettingsCopy({
    revision: 1,
    settings: { ...USER_SETTINGS_DEFAULTS, theme },
    sets: { phone: onPhone === undefined ? {} : { theme: onPhone } },
  });

const blocked = {
  getItem: () => {
    throw new Error("blocked");
  },
  setItem: () => {
    throw new Error("blocked");
  },
  removeItem: () => {
    throw new Error("blocked");
  },
};

describe("the theme a page starts with", () => {
  let root: Element;
  const themeAfterStart = (screen = computer) => {
    applyStartTheme(localSettingsCopy(), screen, root);
    return root.getAttribute("data-theme");
  };
  beforeEach(() => {
    window.localStorage.clear();
    root = document.createElement("div");
  });

  it("is that of the settings known from the last time, for this kind of device", () => {
    localSettingsCopy().save(copyWith("dark", "light"));
    expect(themeAfterStart()).toBe("dark");
    expect(themeAfterStart(phone)).toBe("light");
  });

  it("is the system's without a copy, after the setting System, and with a copy nobody wrote", () => {
    expect(themeAfterStart()).toBeNull();
    localSettingsCopy().save(copyWith("system"));
    expect(themeAfterStart()).toBeNull();
    window.localStorage.setItem(SETTINGS_COPY_KEY, "pink");
    expect(themeAfterStart()).toBeNull();
  });

  it("is the system's when the storage is blocked", () => {
    const copy = localSettingsCopy(blocked);
    copy.save(copyWith("dark"));
    applyStartTheme(copy, computer, root);
    expect(root.hasAttribute("data-theme")).toBe(false);
  });

  it("follows the settings afterwards", () => {
    showTheme("dark", root);
    expect(root.getAttribute("data-theme")).toBe("dark");
    showTheme("system", root);
    expect(root.hasAttribute("data-theme")).toBe(false);
  });

  it("replaces the theme that was kept alone before", () => {
    window.localStorage.setItem("fdash.theme", "dark");
    localSettingsCopy().save(copyWith("light"));
    expect(window.localStorage.getItem("fdash.theme")).toBeNull();
  });
});
