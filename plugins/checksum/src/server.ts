import { actions, definePlugin } from "@fdash-app/plugin-sdk/server";
import { checksumTask } from "./checksum-task.ts";
import { pathJson } from "./paths.ts";

/** Built-in Checksum plugin (brief 8.3, M5): SHA-256 of the selected files as a report. */
export default definePlugin({
  requires: ["commands", "tasks", "files.read", "job.progress"],
  commands: {
    "checksum.sha256": (request) => {
      const count = request.selection.length;
      if (count === 0) return actions.message("info", "Select the files to hash first.");
      return actions.startTask(
        "hash",
        { paths: request.selection.map(pathJson) },
        count === 1 ? "SHA-256 of 1 file" : `SHA-256 of ${count} files`,
      );
    },
  },
  tasks: { hash: checksumTask },
});
