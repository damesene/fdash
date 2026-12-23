import { pageViteConfig } from "@fdash-app/plugin-sdk/vite";
import { defineConfig } from "vite";

/**
 * pdf.js files copied by name: data it fetches from a folder (`cmaps/`, `standard_fonts/`,
 * `wasm/`) and its licence (`LICENSE`, Apache-2.0).
 */
const PDFJS_FILE = /pdfjs-dist[\\/](?:(cmaps|standard_fonts|wasm)[\\/])?[^\\/]+$/;

/**
 * Builds the viewer page (brief 8.7) the way every plugin page is built (the SDK's
 * `pageViteConfig`, ADR-0035), from the SDK's sources directly (the repository's condition).
 * pdf.js runs in the page (a sandboxed page cannot start a worker), its worker code in a chunk of
 * its own; the data files it fetches by name keep their names under `dist/ui/pdfjs/` and are never
 * inlined (the page's CSP fetches only from the server).
 */
export default defineConfig(
  pageViteConfig({
    resolve: { conditions: ["@fdash-app/source"] },
    build: {
      assetsInlineLimit: 0,
      chunkSizeWarningLimit: 2048,
      rolldownOptions: {
        output: {
          assetFileNames: (asset) => {
            const source = asset.originalFileNames[0] ?? "";
            const file = PDFJS_FILE.exec(source);
            if (file === null) return "assets/[name]-[hash][extname]";
            return file[1] === undefined ? "pdfjs/[name][extname]" : `pdfjs/${file[1]}/[name][extname]`;
          },
        },
      },
    },
  }),
);
