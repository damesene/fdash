// Runs a step of `pnpm check` only when something its result depends on changed since it last passed.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cargoVersion } from "../rust/cargo.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));

/** Every file below `paths` that git would commit, new ones included. */
function inputFiles(paths) {
  const args = ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...paths];
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return result.status === 0 ? result.stdout.split("\0").filter((name) => name !== "") : undefined;
}

/** A hash of the toolchain and the inputs; undefined when they cannot be listed (no git). */
function inputHash(paths) {
  const files = inputFiles(paths);
  if (files === undefined) return undefined;
  const hash = createHash("sha256").update(`${cargoVersion()}${process.version}`);
  for (const name of [...new Set(files)].sort()) {
    hash.update(`\0${name}\0`);
    // A deleted file is still listed until the deletion is staged.
    hash.update(readOptional(join(root, name)) ?? "deleted");
  }
  return hash.digest("hex");
}

function readOptional(path) {
  try {
    return readFileSync(path);
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}

/**
 * The exit code of `run`, or 0 at once when the files below `paths` and the toolchain are those of its last
 * pass. `always` ignores that pass.
 */
export async function unlessPassed({ name, paths, always = false, run }) {
  const passFile = join(root, "node_modules/.cache/fdash-check", `${name}-${process.platform}`);
  const hash = inputHash(paths);
  if (!always && hash !== undefined && readOptional(passFile)?.toString("utf8") === hash) {
    process.stdout.write(`The inputs of ${name} are the same as in its last pass\n`);
    return 0;
  }
  const code = await run();
  // The inputs as they were when the run began: a change during it is checked by the next run.
  if (code === 0 && hash !== undefined) {
    mkdirSync(dirname(passFile), { recursive: true });
    writeFileSync(passFile, hash);
  }
  return code;
}
