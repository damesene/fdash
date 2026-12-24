import { mkdir, readdir, realpath, rm } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

/**
 * The only folders of the repository the staging and packaging scripts may empty, relative to its
 * root. Everything else in it is a source, an installed dependency or somebody's file.
 */
const OUTPUT_FOLDERS = ["apps/desktop/stage", "apps/desktop/release", "apps/web/dist", ".test-tmp"];

/** The real path of `path`, whose last parts may not exist yet. */
async function realPathOf(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT" || dirname(path) === path) throw error;
    return join(await realPathOf(dirname(path)), basename(path));
  }
}

/** `path` relative to `folder` with `/`, or undefined when it is not inside it. */
function inside(folder: string, path: string): string | undefined {
  const relation = relative(folder, path);
  if (relation === ".." || relation.startsWith(`..${sep}`) || isAbsolute(relation)) return undefined;
  return relation.split(sep).join("/");
}

/**
 * Makes `folder` an empty folder for a script's output and returns its absolute path. A recursive
 * delete with a mistyped path would destroy files, so it only empties a folder below
 * `OUTPUT_FOLDERS` of `repo` that no link leads elsewhere. A folder outside the repository (the
 * image build's `/runtime`) is never emptied: it must be missing or empty already.
 */
export async function emptyOutputFolder(folder: string, repo: string): Promise<string> {
  const target = resolve(folder);
  const inRepo = inside(resolve(repo), target);
  if (inRepo === undefined) {
    const entries = await readdir(target).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    // The repository may also be reached through its real path or lie below `target`.
    if (entries.length > 0) throw new Error(`${target} is outside the repository and not empty`);
  } else {
    if (!OUTPUT_FOLDERS.some((allowed) => inRepo === allowed || inRepo.startsWith(`${allowed}/`))) {
      throw new Error(`${target} is not an output folder (${OUTPUT_FOLDERS.join(", ")})`);
    }
    const real = await realPathOf(target);
    if (inside(await realpath(repo), real) !== inRepo) throw new Error(`${target} leads to ${real}`);
    await rm(target, { recursive: true, force: true });
  }
  await mkdir(target, { recursive: true });
  return target;
}
