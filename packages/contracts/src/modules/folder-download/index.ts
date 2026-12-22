/**
 * Folder download (ADR-0031, ADR-0032, ADR-0033): the per-user data of the folder download module,
 * one document with the download format the user chose with "Always use" in "Download as…".
 * Removing the module: see web-core's `modules/folder-download/index.ts`.
 */
import { z } from "zod";
import { PLUGIN_ID_PATTERN } from "../../plugins/manifest-contributions.ts";
import { defineUserData } from "../../user-data/define-user-data.ts";

/** A download format: a plugin's operation of the download role. */
export const DownloadFormatRefSchema = z.strictObject({
  pluginId: z.string().regex(PLUGIN_ID_PATTERN),
  operationId: z.string().min(1).max(64),
});

export type DownloadFormatRefDto = z.infer<typeof DownloadFormatRefSchema>;

/** `users/<userId>/folder-download.json`: the default format; `null` until the user chose one. */
export const FOLDER_DOWNLOAD_DATA = defineUserData({
  key: "folder-download",
  shape: "document",
  schema: z.strictObject({ defaultFormat: DownloadFormatRefSchema.nullable() }),
  schemaVersion: 1,
  limits: {},
  empty: { defaultFormat: null },
});
