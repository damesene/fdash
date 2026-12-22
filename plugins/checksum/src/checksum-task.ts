import {
  type JsonValue,
  pluginError,
  type Report,
  type TaskContext,
  type VfsPath,
} from "@fdash-app/plugin-sdk/server";
import { displayName } from "./paths.ts";
import { Sha256 } from "./sha256.ts";

const REPORT_COLUMNS: Report["columns"] = [
  { id: "name", title: "Name", kind: "text" },
  { id: "size", title: "Size", kind: "number" },
  { id: "sha256", title: "SHA-256", kind: "text" },
];

/**
 * Hashes every selected file while its bytes stream from the core and returns one report row per
 * file (name, size, SHA-256). Folders and other entries are listed with an empty checksum.
 */
export async function checksumTask(input: JsonValue, t: TaskContext): Promise<{ report: Report }> {
  const paths = pathsOf(input);
  const entries = [];
  for (const path of paths) entries.push({ path, entry: await t.files.stat(path) });
  const bytesTotal = entries.reduce(
    (sum, { entry }) => sum + (entry.kind === "file" ? (entry.size ?? 0) : 0),
    0,
  );
  let bytesDone = 0;
  const rows: JsonValue[] = [];
  for (const [index, { path, entry }] of entries.entries()) {
    const name = displayName(path);
    if (entry.kind !== "file") {
      rows.push({ name, size: null, sha256: `(${entry.kind}, not hashed)` });
      continue;
    }
    const hash = new Sha256();
    let size = 0;
    for await (const chunk of t.files.read(path)) {
      if (t.signal.aborted) throw pluginError("cancelled", "Cancelled");
      hash.update(chunk);
      size += chunk.length;
      bytesDone += chunk.length;
      t.progress({ phase: "working", itemsDone: index, itemsTotal: entries.length, bytesDone, bytesTotal });
    }
    rows.push({ name, size, sha256: hash.hex() });
    t.progress({ phase: "working", itemsDone: index + 1, itemsTotal: entries.length, bytesDone, bytesTotal });
  }
  return { report: { title: "SHA-256 checksums", columns: REPORT_COLUMNS, rows } };
}

/** The task input the command builds: `{ paths }`, the selected paths. */
function pathsOf(input: JsonValue): readonly VfsPath[] {
  const paths =
    typeof input === "object" && input !== null && !Array.isArray(input) ? input.paths : undefined;
  if (!Array.isArray(paths) || paths.length === 0) throw pluginError("invalidInput", "No files to hash");
  // The core checked the paths when the command ran; the task trusts their shape.
  return paths as unknown as readonly VfsPath[];
}
