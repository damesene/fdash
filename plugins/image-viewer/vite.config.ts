// biome-ignore lint/style/noRestrictedImports: build configuration, not plugin code; it copies a licence text into dist.
import { readFile } from "node:fs/promises";
import { pageViteConfig } from "@fdash-app/plugin-sdk/vite";
import { defineConfig } from "vite";

/** `thumbhash`'s MIT text, kept in `third-party/` because its package ships none (ADR-0030). */
const THUMBHASH_LICENSE = new URL("./third-party/thumbhash-LICENSE", import.meta.url);

/**
 * Builds the viewer page (brief 8.7) the way every plugin page is built (the SDK's
 * `pageViteConfig`, ADR-0035), from the SDK's sources directly (the repository's condition), with
 * the licence text of the bundled `thumbhash` next to the page.
 */
export default defineConfig(
  pageViteConfig({
    resolve: { conditions: ["@fdash-app/source"] },
    plugins: [
      {
        name: "fdash-copy-licenses",
        async generateBundle() {
          const source = await readFile(THUMBHASH_LICENSE);
          this.emitFile({ type: "asset", fileName: "licenses/thumbhash/LICENSE", source });
        },
      },
    ],
  }),
);
