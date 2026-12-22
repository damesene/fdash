import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";

/** Files that hold code a plugin process can run: the manifest names them, `dist/` holds them. */
const CODE_FILE = /\.(?:js|mjs|cjs|wasm)$/;

/**
 * The SHA-256 of a plugin package's code (ADR-0034, codec choice): `manifest.json` and every
 * `.js`, `.mjs`, `.cjs` and `.wasm` file below `dist/`, by relative path in sorted order, each as
 * `<path>\0<length>\0<bytes>`. The core grants a process right such as `--allow-worker` only to a
 * built-in plugin whose digest equals the one taken at startup from the application folder, so
 * another package under the same id, or a changed file, does not get it.
 */
export async function pluginPackageDigest(location: string): Promise<string> {
  const files = ["manifest.json", ...(await codeFiles(location, join(location, "dist")))].sort();
  const hash = createHash("sha256");
  for (const file of files) {
    const bytes = await readFile(join(location, file));
    hash.update(`${file}\u0000${bytes.length}\u0000`);
    hash.update(bytes);
  }
  return hash.digest("hex");
}

async function codeFiles(root: string, folder: string): Promise<string[]> {
  let entries: import("node:fs").Dirent[];
  try {
    entries = await readdir(folder, { withFileTypes: true });
  } catch {
    return [];
  }
  const found: string[] = [];
  for (const entry of entries) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) found.push(...(await codeFiles(root, path)));
    else if (entry.isFile() && CODE_FILE.test(entry.name))
      found.push(relative(root, path).split(sep).join("/"));
  }
  return found;
}
