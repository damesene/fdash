import { defineConfig } from "vite";

/**
 * Builds the viewer page (`ui/index.html` with its script bundled) into `dist/ui/` (manifest
 * `page`), linked relatively so fdash can serve it from wherever the plugin's files live.
 */
export default defineConfig({
  root: "ui",
  base: "./",
  build: {
    outDir: "../dist/ui",
    emptyOutDir: true,
    target: "es2024",
    // One script file: the page's Content-Security-Policy allows scripts from the plugin's own files only.
    modulePreload: false,
  },
});
