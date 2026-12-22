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
 * Builds the viewer page (`ui/index.html` with its script bundled) into `dist/ui/` (manifest
 * `page`), linked relatively so fdash can serve it from wherever the plugin's files live.
 */
export default defineConfig({
  root: "ui",
  base: "./",
  publicDir: SDK_PAGE_FILES,
  build: {
    outDir: "../dist/ui",
    emptyOutDir: true,
    target: "es2024",
    // One script file: the page's Content-Security-Policy allows scripts from the plugin's own files only.
    modulePreload: false,
  },
});
