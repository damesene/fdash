import { createRequire } from "node:module";
import { dirname } from "node:path";
import { defineConfig } from "vite";

/**
 * The SDK's page files (`fdash-theme.js`, the head script that applies fdash's theme before the
 * first paint), copied next to the page as they are: the page references it as a classic script.
 */
const SDK_PAGE_FILES = dirname(
  createRequire(import.meta.url).resolve("@fdash-app/plugin-sdk/page/fdash-theme.js"),
);

/**
 * Builds the viewer page (brief 8.7): `ui/index.html` with its script bundled, into `dist/ui/`,
 * linked relatively so fdash can serve it from wherever the plugin's files live (HTTP today, a
 * custom protocol in a desktop shell). The SDK's sources are used directly.
 */
export default defineConfig({
  root: "ui",
  base: "./",
  publicDir: SDK_PAGE_FILES,
  resolve: { conditions: ["@fdash-app/source"] },
  build: {
    outDir: "../dist/ui",
    emptyOutDir: true,
    target: "es2024",
    // One script file: the page's CSP allows scripts from the plugin's own files only.
    modulePreload: false,
  },
});
