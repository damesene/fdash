// biome-ignore lint/style/noRestrictedImports: build configuration, not plugin code; it copies the codec files into dist.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const modules = fileURLToPath(new URL("./node_modules/", import.meta.url));

/**
 * Files copied into `dist` as they are: the `wasm-vips` files that run next to the bundle (its
 * worker threads load the module file itself) and the licence texts of everything bundled
 * (ADR-0030; `THIRD-PARTY-NOTICES.md` lists them).
 */
const COPIED: readonly (readonly [string, string])[] = [
  ["wasm-vips/lib/vips-node.mjs", "vendor/wasm-vips/vips-node.mjs"],
  ["wasm-vips/lib/vips.wasm", "vendor/wasm-vips/vips.wasm"],
  ["wasm-vips/LICENSE", "licenses/wasm-vips/LICENSE"],
  ["wasm-vips/THIRD-PARTY-NOTICES.md", "licenses/wasm-vips/THIRD-PARTY-NOTICES.md"],
  ...["jpeg", "png", "webp"].flatMap((codec): [string, string][] => [
    [`@jsquash/${codec}/LICENSE`, `licenses/jsquash-${codec}/LICENSE`],
    [`@jsquash/${codec}/codec/LICENSE.codec.md`, `licenses/jsquash-${codec}/LICENSE.codec.md`],
  ]),
  ["@jsquash/resize/LICENSE", "licenses/jsquash-resize/LICENSE"],
  ["@jsquash/resize/lib/resize/LICENSE.codec.md", "licenses/jsquash-resize/LICENSE.codec.md"],
];

/**
 * Builds the plugin's server entry as one ES module (brief 8.2) with the SDK and the Squoosh
 * codecs bundled in (their `.wasm` inlined through `import source`), and `wasm-vips` copied to
 * `dist/vendor/wasm-vips/` unbundled (ADR-0034).
 */
export default defineConfig({
  resolve: { conditions: ["@fdash-app/source"] },
  build: {
    outDir: "dist",
    emptyOutDir: false,
    target: "es2024",
    minify: false,
    lib: { entry: "src/server.ts", formats: ["es"], fileName: () => "server.js" },
    rollupOptions: { external: [/\/vendor\/wasm-vips\//] },
  },
  plugins: [
    {
      name: "fdash-copy-vendor-files",
      async generateBundle() {
        for (const [from, to] of COPIED) {
          this.emitFile({ type: "asset", fileName: to, source: await readFile(`${modules}${from}`) });
        }
      },
    },
  ],
});
