import { frameThemeFragment } from "@fdash-app/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";

/** The head script pages reference (`@fdash-app/plugin-sdk/page/fdash-theme.js`), a plain file. */
const SCRIPT = "../page/fdash-theme.js";

let runs = 0;

/** Runs the head script in a page whose URL has `hash`; answers what it set on the root element. */
async function runIn(hash: string): Promise<Record<string, string>> {
  const set: Record<string, string> = {};
  vi.stubGlobal("window", { location: { hash } });
  vi.stubGlobal("document", {
    documentElement: {
      style: {
        setProperty: (name: string, value: string) => {
          set[name] = value;
        },
      },
    },
  });
  vi.resetModules();
  runs += 1;
  await import(/* @vite-ignore */ `${SCRIPT}?run=${String(runs)}`);
  return set;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the page head script", () => {
  it("applies the theme fdash puts in the URL fragment to the root element", async () => {
    const theme = {
      "--fd-fg": "oklch(0.2 0 0)",
      "--fd-font-sans": '"Inter", system-ui, sans-serif',
      "--fd-list-bg": "#fff",
    };
    expect(await runIn(frameThemeFragment(theme))).toEqual(theme);
  });

  it("takes only tokens the protocol allows, and nothing without a fragment", async () => {
    expect(await runIn("#color=red&--fd-X=1&--fd-ok=1")).toEqual({ "--fd-ok": "1" });
    expect(await runIn(`#--fd-long=${"x".repeat(201)}`)).toEqual({});
    expect(await runIn("")).toEqual({});
  });
});
