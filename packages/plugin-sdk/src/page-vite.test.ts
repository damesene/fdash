import { describe, expect, it } from "vitest";
import { PAGE_LICENSE_FILE, pageViteConfig, SDK_PAGE_DIR, SDK_PAGE_FILES } from "../vite/index.js";

describe("pageViteConfig (the Vite configuration of every plugin page, ADR-0035)", () => {
  it("builds ui/ into dist/ui/ relatively, without module preload, with the SDK's page files", () => {
    const config = pageViteConfig();
    expect(config).toMatchObject({
      root: "ui",
      base: "./",
      publicDir: SDK_PAGE_DIR,
      build: {
        outDir: "../dist/ui",
        emptyOutDir: true,
        target: "es2024",
        modulePreload: false,
        license: { fileName: PAGE_LICENSE_FILE },
      },
    });
    expect(SDK_PAGE_DIR.replaceAll("\\", "/")).toMatch(/\/plugin-sdk\/page\/?$/);
    expect(SDK_PAGE_FILES).toEqual(["fdash-theme.js", "fdash-page.css"]);
  });

  it("merges a page's own options in and keeps the base", () => {
    const config = pageViteConfig({
      resolve: { conditions: ["@fdash-app/source"] },
      build: { assetsInlineLimit: 0 },
    });
    expect(config.resolve?.conditions).toEqual(["@fdash-app/source"]);
    expect(config.build).toMatchObject({ assetsInlineLimit: 0, outDir: "../dist/ui", modulePreload: false });
  });
});
