import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../../../", import.meta.url));

const TEXT_FILE = /(\.(ts|tsx|cts|mts|js|mjs|cjs|json|md|ya?ml|sh|html|css|toml|rs|wit)|\/Dockerfile)$/;
/** Dependencies, build output and scratch folders. */
const SKIPPED = new Set(["node_modules", "dist", "build", "target", "coverage", "stage", "release"]);

/** The text files of the repository in `dir` (`"."` or `"./docs"`), relative to its root. */
export function textFiles(dir: string): string[] {
  return readdirSync(join(repo, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isFile()) return TEXT_FILE.test(path) ? [path.slice(2)] : [];
    const hidden = entry.name.startsWith(".") && entry.name !== ".github";
    // `release` is the desktop app's output, but also the source folder `tooling/release`.
    const skipped = SKIPPED.has(entry.name) && path !== "./tooling/release";
    return entry.isDirectory() && !hidden && !skipped ? textFiles(path) : [];
  });
}
