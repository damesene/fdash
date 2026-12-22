/// <reference types="vite/client" />

/**
 * The pdf.js data files the page serves next to itself (`dist/ui/pdfjs/`, named as pdf.js asks for
 * them; see `vite.config.ts`): character maps for CJK text, the Foxit standard fonts (Symbol and
 * Dingbats; Helvetica and the others come from the system's fonts) and the JavaScript decoders of
 * JPEG 2000 and JBIG2 images, since the page's CSP compiles no WebAssembly. Listing them here makes
 * the build copy them, with pdf.js's licence; Liberation fonts and the `.wasm` files are left out
 * (decisions-log).
 */
const FILES = import.meta.glob(
  [
    "../node_modules/pdfjs-dist/LICENSE",
    "../node_modules/pdfjs-dist/cmaps/*.bcmap",
    "../node_modules/pdfjs-dist/cmaps/LICENSE",
    "../node_modules/pdfjs-dist/standard_fonts/Foxit*.pfb",
    "../node_modules/pdfjs-dist/standard_fonts/LICENSE_FOXIT",
    "../node_modules/pdfjs-dist/wasm/*_nowasm_fallback.js",
    "../node_modules/pdfjs-dist/wasm/LICENSE_*",
  ],
  { query: "?url", import: "default", eager: true },
);

/** How many data files the build copied (the import keeps them in the build). */
export const PDFJS_DATA_FILES = Object.keys(FILES).length;

/** The folders pdf.js fetches its data from, absolute (relative to this page). */
export function pdfjsDataUrls(base: string): {
  readonly cMapUrl: string;
  readonly standardFontDataUrl: string;
  readonly wasmUrl: string;
} {
  return {
    cMapUrl: new URL("pdfjs/cmaps/", base).href,
    standardFontDataUrl: new URL("pdfjs/standard_fonts/", base).href,
    wasmUrl: new URL("pdfjs/wasm/", base).href,
  };
}
