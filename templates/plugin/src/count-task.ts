import {
  type JsonValue,
  pluginError,
  type Report,
  type TaskContext,
  type VfsPath,
} from "@fdash-app/plugin-sdk/server";
import { displayName } from "./paths.ts";
import { WordCounter } from "./word-counter.ts";

const COLUMNS: Report["columns"] = [
  { id: "name", title: "Name", kind: "text" },
  { id: "lines", title: "Lines", kind: "number" },
  { id: "words", title: "Words", kind: "number" },
  { id: "bytes", title: "Bytes", kind: "number" },
];

/**
 * The `count` task: runs as a job in its own process, reads each selected file as it streams from
 * fdash (read only, as `permissions.fs` allows), reports progress and returns a report.
 */
export async function countTask(input: JsonValue, t: TaskContext): Promise<{ report: Report }> {
  const paths = pathsOf(input);
  const rows: JsonValue[] = [];
  for (const [index, path] of paths.entries()) {
    const name = displayName(path);
    t.progress({ phase: "working", itemsDone: index, itemsTotal: paths.length, current: name });
    const entry = await t.files.stat(path);
    if (entry.kind !== "file") {
      rows.push({ name, lines: null, words: null, bytes: null });
      continue;
    }
    const counter = new WordCounter();
    for await (const chunk of t.files.read(path)) {
      if (t.signal.aborted) throw pluginError("cancelled", "Cancelled");
      counter.add(chunk);
    }
    rows.push({ name, ...counter.counts() });
  }
  t.progress({ phase: "working", itemsDone: paths.length, itemsTotal: paths.length });
  return { report: { title: "Word count", columns: COLUMNS, rows } };
}

/** The input the command builds: `{ paths }`. */
function pathsOf(input: JsonValue): readonly VfsPath[] {
  const paths =
    typeof input === "object" && input !== null && !Array.isArray(input) ? input.paths : undefined;
  if (!Array.isArray(paths) || paths.length === 0) throw pluginError("invalidInput", "No files to count");
  // fdash checked the paths when the command ran.
  return paths as unknown as readonly VfsPath[];
}
