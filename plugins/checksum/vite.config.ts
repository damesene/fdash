import { defineConfig } from "vite";

/**
 * Builds the plugin's server entry as one ES module (brief 8.2): the SDK is bundled in, so the
 * plugin folder needs nothing else at run time. The SDK's sources are used directly.
 */
export default defineConfig({
  resolve: { conditions: ["@fdash-app/source"] },
  build: {
    outDir: "dist",
    emptyOutDir: false,
    target: "es2024",
    minify: false,
    lib: { entry: "src/server.ts", formats: ["es"], fileName: () => "server.js" },
  },
});
