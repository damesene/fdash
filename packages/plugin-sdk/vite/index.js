// Plugin SDK, build helper (m6 item 18, A1): the Vite configuration of a plugin page, the same for
// every page (ADR-0035): `ui/index.html` with its script bundled into `dist/ui/`, linked
// relatively so fdash can serve it from wherever the plugin's files live, without module preload
// (the page's Content-Security-Policy runs scripts from the plugin's own files only), and the
// SDK's page files (`fdash-theme.js`, `fdash-page.css`) copied next to the page as they are, and
// the licences of every bundled dependency in `THIRD-PARTY-LICENSES.md` (Vite's `build.license`).
//
//   // vite.ui.config.ts (or vite.config.ts of a plugin that has pages only)
//   import { pageViteConfig } from "@fdash-app/plugin-sdk/vite";
//   import { defineConfig } from "vite";
//   export default defineConfig(pageViteConfig());
//
// Build-time code for Node and Vite (an optional peer dependency), apart from the SDK's runtime
// entries, which stay free of Node types (ADR-0035). Plain JavaScript, so a config loads it
// without a build of the SDK; `index.d.ts` holds its types.
import { fileURLToPath } from "node:url";
import { mergeConfig } from "vite";

/** The folder of the SDK's page files, Vite's `publicDir` of a plugin page. */
export const SDK_PAGE_DIR = fileURLToPath(new URL("../page/", import.meta.url));

/** The SDK's page files a built page has next to its `index.html`. */
export const SDK_PAGE_FILES = ["fdash-theme.js", "fdash-page.css"];

/** The page's notice file: the licences of the dependencies bundled into it, next to `index.html`. */
export const PAGE_LICENSE_FILE = "THIRD-PARTY-LICENSES.md";

/** The configuration of a plugin page, with `extra` merged in (Vite's `mergeConfig`). */
export function pageViteConfig(extra = {}) {
  return mergeConfig(
    {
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
    },
    extra,
  );
}
