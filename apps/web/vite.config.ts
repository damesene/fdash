import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { build, defineConfig, type Plugin } from "vite";

/** The service worker's source, relative to the web app's root. */
const SERVICE_WORKER_ENTRY = "src/infrastructure/service-worker/service-worker.ts";

/**
 * Builds the service worker (brief 11.9) after the app: one self-contained classic script at
 * `/sw.js`, so it shares no chunk with the app and runs in every browser. It gets the list of this
 * build's files to precache; that list also makes `sw.js` differ for every build, which is how the
 * browser notices a new version of the worker. (Files of `public/` are precached by the worker
 * itself from the manifest, so this file needs no Node built-ins.)
 */
function serviceWorker(): Plugin {
  let root = "";
  let outDir = "";
  let files: string[] = [];
  return {
    name: "fdash-service-worker",
    apply: "build",
    configResolved(config) {
      root = config.root;
      outDir = config.build.outDir;
    },
    writeBundle(_options, bundle) {
      files = Object.keys(bundle)
        .filter((name) => !name.endsWith(".map") && name !== "index.html")
        .map((name) => `/${name}`)
        .sort();
    },
    async closeBundle() {
      await build({
        configFile: false,
        root,
        logLevel: "warn",
        resolve: { conditions: ["@fdash/source"] },
        define: { __FDASH_PRECACHE__: JSON.stringify(files) },
        build: {
          outDir,
          emptyOutDir: false,
          copyPublicDir: false,
          sourcemap: false,
          lib: {
            entry: SERVICE_WORKER_ENTRY,
            formats: ["iife"],
            name: "fdashServiceWorker",
            fileName: () => "sw.js",
          },
        },
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), serviceWorker()],
  resolve: { conditions: ["@fdash/source"] },
  server: {
    host: "127.0.0.1",
    proxy: { "/api": { target: "http://127.0.0.1:8080", ws: true } },
  },
  build: { outDir: "dist", sourcemap: true },
});
