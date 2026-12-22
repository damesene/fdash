/**
 * Folder download, the app's half (ADR-0031, ADR-0033; web-core `modules/folder-download` holds
 * the rules and commands, contracts `modules/folder-download` the stored default format). The only
 * file other code may import; `modules/registry.ts` does. See web-core's
 * `modules/folder-download/index.ts` for how to remove the module.
 */
import type { WebModule } from "../web-module.ts";
import { FolderDownloadRuntime } from "./folder-download-runtime.ts";
import { FOLDER_DOWNLOAD_STRINGS } from "./folder-download-strings.ts";

export const FOLDER_DOWNLOAD_WEB_MODULE: WebModule = {
  id: "folder-download",
  strings: FOLDER_DOWNLOAD_STRINGS,
  create: (host) => new FolderDownloadRuntime(host),
};
