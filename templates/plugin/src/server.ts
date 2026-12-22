import { actions, definePlugin } from "@fdash-app/plugin-sdk/server";
import { countTask } from "./count-task.ts";
import { pathJson } from "./paths.ts";

/**
 * The plugin's server code (manifest `entry.server`). `requires` and `uses` repeat the manifest's
 * capabilities: fdash compares them in the handshake. A command answers quickly with an action;
 * long work runs as a task in a job.
 */
export default definePlugin({
  requires: ["commands", "tasks", "files.read", "job.progress", "frame.v2"],
  commands: {
    "word-count.count": (request) => {
      const count = request.selection.length;
      if (count === 0) return actions.message("info", "Select the text files to count first.");
      return actions.startTask(
        "count",
        { paths: request.selection.map(pathJson) },
        count === 1 ? "Count words in 1 file" : `Count words in ${count} files`,
      );
    },
  },
  tasks: { count: countTask },
});
