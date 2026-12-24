import { lstat, readdir } from "node:fs/promises";
import { join, relative, sep } from "node:path";

/**
 * The shape of a staged runtime: a few hundred plain files, no `node_modules` and no link
 * (docs/architecture.md "Runtime bundles"). The npm packages are bundled into the entry points; a
 * tree of them would bring back thousands of files, which electron-builder on macOS runs out of
 * file handles over, and pnpm's links, which a copy on Windows follows and multiplies.
 */
export interface StagedShape {
  readonly files: number;
  readonly bytes: number;
  /** Symbolic links and junctions, relative to the root. */
  readonly links: readonly string[];
  /** `node_modules` folders, relative to the root. */
  readonly modules: readonly string[];
}

/** The runtime must stay below this many files (owner target 2026-12-23). */
export const MAX_FILES = 500;
/** The staged runtime's budget in bytes, about 1.5 times the measured size (m6-performance.md). */
export const MAX_BYTES = 45_000_000;
/** The entry points every runtime of the Node core has: it forks the worker and the plugin host by these paths. */
const PLUGIN_HOST = "apps/plugin-host/dist/main.js";
export const NODE_ENTRIES: readonly string[] = ["apps/worker/dist/main.js", PLUGIN_HOST];
/** The Rust core is one executable, its own worker, built on the system it is for. */
export const rustEntries = (platform: NodeJS.Platform): readonly string[] => [
  platform === "win32" ? "fdash-server.exe" : "fdash-server",
  PLUGIN_HOST,
];

/** Counts what is below `root`, without following links. */
export async function stagedShape(root: string): Promise<StagedShape> {
  const shape = { files: 0, bytes: 0, links: [] as string[], modules: [] as string[] };
  const named = (path: string) => relative(root, path).split(sep).join("/");
  const walk = async (folder: string): Promise<void> => {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isSymbolicLink()) shape.links.push(named(path));
      else if (entry.isDirectory()) {
        if (entry.name === "node_modules") shape.modules.push(named(path));
        await walk(path);
      } else {
        shape.files += 1;
        shape.bytes += (await lstat(path)).size;
      }
    }
  };
  await walk(root);
  return shape;
}

/** What makes a tree of this shape unfit to ship, empty when it may. */
export function shapeProblems(shape: StagedShape): readonly string[] {
  const problems: string[] = [];
  if (shape.files >= MAX_FILES) {
    problems.push(`${String(shape.files)} files, the limit is ${String(MAX_FILES)}`);
  }
  if (shape.bytes > MAX_BYTES) problems.push(`${megabytes(shape.bytes)}, over ${megabytes(MAX_BYTES)}`);
  for (const link of shape.links) problems.push(`${link} is a link`);
  for (const folder of shape.modules) problems.push(`${folder} holds packages that must be bundled`);
  return problems;
}

/** The entry points missing from a tree, as problems. */
export async function missingEntries(root: string, entries = NODE_ENTRIES): Promise<readonly string[]> {
  const missing: string[] = [];
  for (const entry of entries) {
    const found = await lstat(join(root, entry)).then(
      (stats) => stats.isFile(),
      () => false,
    );
    if (!found) missing.push(`${entry} is missing`);
  }
  return missing;
}

export function megabytes(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}
