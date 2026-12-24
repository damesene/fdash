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
/** The staged runtime's budget in bytes, 13 % over the largest one, the image's with 44.2 MB (docs/releasing.md "Sizes"). */
export const MAX_BYTES = 50_000_000;
/** What every runtime starts: the core, one executable built on the system it is for, and its plugin hosts. */
const runtimeEntries = (platform: NodeJS.Platform): readonly string[] => [
  platform === "win32" ? "fdash-server.exe" : "fdash-server",
  "apps/plugin-host/dist/main.js",
];
/** The Node core, which stays in the repository for now but does not ship. */
const NODE_CORE = ["apps/server", "apps/worker", "apps/desktop/dist/core"];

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

/** The entry points missing from a tree and the parts of the Node core left in it, as problems. */
export async function entryProblems(root: string, platform: NodeJS.Platform): Promise<readonly string[]> {
  const problems: string[] = [];
  const stats = (path: string) => lstat(join(root, path)).catch(() => undefined);
  for (const entry of runtimeEntries(platform)) {
    if ((await stats(entry))?.isFile() !== true) problems.push(`${entry} is missing`);
  }
  for (const path of NODE_CORE) {
    if ((await stats(path)) !== undefined) problems.push(`${path} belongs to the Node core`);
  }
  return problems;
}

export function megabytes(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}
