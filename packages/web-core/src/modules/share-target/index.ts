/**
 * The PWA share target (brief 11.9): fdash is offered in other apps' share sheets, and files shared
 * with it are uploaded into a folder the user chooses. The public API of the module; everything
 * else in this folder is internal (AGENTS.md "Features are modules", OQ-9). This half adds the
 * manifest's `share_target` (`webManifest`, read when the app is built) and the share's flow
 * (`handleShare`); the app half (`apps/web/src/modules/share-target`) runs it when the app opens
 * for a share. The port `SharedFilesSource` (`Platform.sharedFiles`), its browser adapter and the
 * service worker's share route are core: the worker is built with the route the manifest names,
 * so without this module it has none.
 *
 * Removing the module: delete this folder and `apps/web/src/modules/share-target`, the lines that
 * name `share-target` in `modules/registry.ts` and `modules/index.ts` here and in
 * `apps/web/src/modules/registry.ts`, and the e2e specs `e2e/*-share-target.spec.ts` with their
 * page object `e2e/pages/share-target-sharing.ts`. `pnpm check:module-removal share-target` proves
 * the rest.
 */
export { type AskFolder, handleShare, type ShareOutcome, type UploadInto } from "./handle-share.ts";
export { SHARE_TARGET_MODULE } from "./share-target-module.ts";
