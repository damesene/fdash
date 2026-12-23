import { readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";

/**
 * Symbolic links (junctions on Windows) under `root` whose target does not exist, as paths. Links are
 * not followed into, so a link cycle cannot loop.
 *
 * A staged runtime (tooling/docker/stage-runtime.mjs) copies pnpm's `node_modules` with its links
 * as they are; pnpm's hoisted `.pnpm/node_modules` also links workspace packages the filtered
 * production install left out (`@fdash-app/architecture`), so those links point nowhere in the
 * staged tree. Linux and Docker ignore them, but electron-builder on Windows fails on a dangling
 * junction (`ENOENT ... stat`).
 */
export async function danglingLinks(root: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (folder: string): Promise<void> => {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isSymbolicLink()) {
        if (
          !(await stat(path).then(
            () => true,
            () => false,
          ))
        )
          found.push(path);
      } else if (entry.isDirectory()) {
        await walk(path);
      }
    }
  };
  await walk(root);
  return found.sort();
}

/** Removes the dangling links under `root` (only the links, never a target) and returns them. */
export async function removeDanglingLinks(root: string): Promise<string[]> {
  const dangling = await danglingLinks(root);
  // `rm` removes a link itself, never what it points to; `recursive` lets it remove a junction.
  for (const path of dangling) await rm(path, { recursive: true, force: true });
  return dangling;
}
