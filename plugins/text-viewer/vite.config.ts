import { defineConfig } from "vite";

/**
 * Builds the viewer page (brief 8.7): `ui/index.html` with its script bundled, into `dist/ui/`,
 * linked relatively so fdash can serve it from wherever the plugin's files live (HTTP today, a
 * custom protocol in a desktop shell). The SDK's sources are used directly.
 */
export default defineConfig({
  root: "ui",
  base: "./",
  resolve: { conditions: ["@fdash-app/source"] },
  build: {
    outDir: "../dist/ui",
    emptyOutDir: true,
    target: "es2024",
    // One script file: the page's CSP allows scripts from the plugin's own files only.
    modulePreload: false,
  },
});
