import { defineConfig } from "vite";

/**
 * Builds the plugin's server entry as one ES module (`dist/server.js`, manifest `entry.server`):
 * the SDK is bundled in, so the plugin package needs nothing else at run time.
 */
export default defineConfig({
  build: {
    outDir: "dist",
    emptyOutDir: false,
    target: "es2024",
    minify: false,
    lib: { entry: "src/server.ts", formats: ["es"], fileName: () => "server.js" },
  },
});
