/**
 * Folder download (owner decision 2026-12-21, ADR-0033): Download of a folder or several items as
 * one file a plugin packs (a zip with archive-zip), streamed by a job, and "Download as…" when
 * several plugins offer a format. The public API of the module; everything else in this folder is
 * internal (AGENTS.md "Features are modules"). The core's download jobs (`CoreClient.createDownloadJob`,
 * `downloadJobUrl`) are core APIs the module calls.
 *
 * Removing the module: delete this folder, `apps/web/src/modules/folder-download` and
 * `packages/contracts/src/modules/folder-download`, the lines that name `folder-download` in
 * `modules/registry.ts` and `modules/index.ts` here, in `apps/web/src/modules/registry.ts` and in
 * the contracts' `modules/registry.ts` and `modules/index.ts`, and the e2e specs
 * `e2e/*-folder-download.spec.ts` with their page object `e2e/pages/folder-download-*.ts`.
 * `pnpm check:module-removal folder-download` proves the rest.
 */
export {
  type DownloadFormat,
  type DownloadFormatRef,
  downloadFormats,
  isFormat,
} from "./download-formats.ts";
export {
  downloadSources,
  type FolderDownloadControls,
  folderDownloadCommands,
} from "./folder-download-commands.ts";
export { FOLDER_DOWNLOAD_MODULE } from "./folder-download-module.ts";
