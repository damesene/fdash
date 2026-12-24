import { lstat, readdir, readFile } from "node:fs/promises";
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
/** The staged runtime's budget in bytes (docs/releasing.md "Sizes"). The core may take half of it. */
export const MAX_BYTES = 62_000_000;
/**
 * The budget of the core's executable, 10 percent over the 30.0 MB of the Windows build on 2026-12-24. 12.8 MB of them
 * came with wasmtime and its compiler (ADR-0042), so a dependency of that size cannot come in unnoticed.
 */
const MAX_EXECUTABLE_BYTES = 33_000_000;
const executableName = (platform: NodeJS.Platform): string =>
  platform === "win32" ? "fdash-server.exe" : "fdash-server";
/** What every runtime starts: the core, one executable built on the system it is for, and its plugin hosts. */
const runtimeEntries = (platform: NodeJS.Platform): readonly string[] => [
  executableName(platform),
  "apps/plugin-host/dist/main.js",
];
/** The Node core, which stays in the repository for now but does not ship. */
const NODE_CORE = ["apps/server", "apps/worker"];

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

/** The server code of the plugins below `root`, as their manifests name it. */
async function pluginEntries(root: string): Promise<readonly string[]> {
  const entries: string[] = [];
  for (const id of await readdir(join(root, "plugins")).catch(() => [])) {
    const text = await readFile(join(root, "plugins", id, "manifest.json"), "utf8");
    const { entry } = JSON.parse(text) as { readonly entry?: { readonly server?: string } };
    if (entry?.server !== undefined) entries.push(`plugins/${id}/${entry.server}`);
  }
  return entries;
}

/** The entry points missing from a tree and the parts of the Node core left in it, as problems. */
export async function entryProblems(root: string, platform: NodeJS.Platform): Promise<readonly string[]> {
  const problems: string[] = [];
  const stats = (path: string) => lstat(join(root, path)).catch(() => undefined);
  for (const entry of [...runtimeEntries(platform), ...(await pluginEntries(root))]) {
    if ((await stats(entry))?.isFile() !== true) problems.push(`${entry} is missing`);
  }
  for (const path of NODE_CORE) {
    if ((await stats(path)) !== undefined) problems.push(`${path} belongs to the Node core`);
  }
  return problems;
}

/** Whether the core's executable keeps its budget; one that is missing is the problem of `entryProblems`. */
export async function executableProblems(
  root: string,
  platform: NodeJS.Platform,
  maxBytes = MAX_EXECUTABLE_BYTES,
): Promise<readonly string[]> {
  const executable = executableName(platform);
  const size = await lstat(join(root, executable)).then(
    (stats) => stats.size,
    () => 0,
  );
  return size > maxBytes ? [`${executable} has ${megabytes(size)}, over ${megabytes(maxBytes)}`] : [];
}

export function megabytes(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}
