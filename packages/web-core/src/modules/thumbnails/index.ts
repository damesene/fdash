/**
 * List thumbnails (ADR-0034): a file's rendition in place of its row icon, switched by the device
 * setting "Thumbnails in the list". The public API of the module; everything else in this folder is
 * internal (AGENTS.md "Features are modules").
 *
 * Removing the module: delete this folder and `apps/web/src/modules/thumbnails`, the lines that
 * name `thumbnails` in `modules/registry.ts` and `modules/index.ts` here and in
 * `apps/web/src/modules/registry.ts`, and the e2e specs `e2e/*-thumbnails.spec.ts` with their page
 * object `e2e/pages/thumbnails-rows.ts`. `pnpm check:module-removal thumbnails` proves the rest.
 */
export {
  LIST_THUMBNAIL_EDGE,
  mayHaveRendition,
  type RenditionItem,
  renditionItems,
} from "./rendition-items.ts";
export { THUMBNAILS_MODULE, THUMBNAILS_SETTING } from "./thumbnails-module.ts";
