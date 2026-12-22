import { definePlugin } from "@fdash-app/plugin-sdk/server";
import { packCommand, unpackCommand, unpackLaterCommand, unpackToCommand } from "./commands.ts";
import { pack } from "./pack.ts";
import { unpack } from "./unpack.ts";
import { openZipFolder } from "./zip-folder.ts";

/**
 * Built-in zip plugin (M5): browse `.zip` archives as read-only folders, copy files out of them,
 * unpack them (at once, or later through a job waiting on the jobs bar) and pack files and folders
 * into new archives. Only `@fdash-app/plugin-sdk` is used; the
 * format code is in `zip/`.
 */
export default definePlugin({
  requires: ["commands", "vfs.provider", "operation.streams", "files.read", "job.progress", "jobs.drafts"],
  // As the manifest says: its `pack` is also the download format of folders (ADR-0033); the forms
  // of "Pack into zip" and "Unpack to…" (SDK 0.5).
  uses: ["operation.download", "forms"],
  commands: {
    "archive-zip.unpack": unpackLaterCommand,
    "archive-zip.unpack-here": unpackCommand("here"),
    "archive-zip.unpack-to-folder": unpackCommand("folder"),
    "archive-zip.unpack-to": unpackToCommand,
    "archive-zip.pack": packCommand,
  },
  vfsProviders: { zip: { open: (source) => openZipFolder(source) } },
  operations: { unpack, pack },
});
