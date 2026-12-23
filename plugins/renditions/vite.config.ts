// biome-ignore lint/style/noRestrictedImports: build configuration, not plugin code; it copies the codec files into dist.
import { readFile, realpath } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const modules = fileURLToPath(new URL("./node_modules/", import.meta.url));
/** Licence texts the packages do not ship, kept in the repository (`third-party/`, never staged). */
const thirdParty = fileURLToPath(new URL("./third-party/", import.meta.url));

/**
 * Files copied into `dist` as they are: the `wasm-vips` files that run next to the bundle (its
 * worker threads load the module file itself) and the licence texts of everything bundled
 * (ADR-0030; `THIRD-PARTY-NOTICES.md` lists them), from the plugin's `node_modules`.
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
 * Texts from `third-party/`: the LGPL-3.0 that covers libvips, glib, libexif and libheif inside
 * `wasm-vips`, the GPL-3.0 it builds on, and `thumbhash`'s MIT text (its package ships none).
 */
const KEPT: readonly (readonly [string, string])[] = [
  ["LGPL-3.0.txt", "licenses/wasm-vips/LGPL-3.0.txt"],
  ["GPL-3.0.txt", "licenses/wasm-vips/GPL-3.0.txt"],
  ["thumbhash-LICENSE", "licenses/thumbhash/LICENSE"],
];

/** `wasm-feature-detect` is a dependency of `@jsquash/webp`: its pnpm sibling folder. */
async function featureDetectLicense(): Promise<string> {
  const webp = await realpath(`${modules}@jsquash/webp`);
  return `${webp}/../../wasm-feature-detect/LICENSE`;
}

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
        const files: (readonly [string, string])[] = [
          ...COPIED.map(([from, to]) => [`${modules}${from}`, to] as const),
          ...KEPT.map(([from, to]) => [`${thirdParty}${from}`, to] as const),
          [await featureDetectLicense(), "licenses/wasm-feature-detect/LICENSE"],
        ];
        for (const [from, to] of files) {
          this.emitFile({ type: "asset", fileName: to, source: await readFile(from) });
        }
      },
    },
  ],
});
