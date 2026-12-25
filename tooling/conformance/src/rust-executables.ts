import { spawnSync } from "node:child_process";
import { cp, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { builtElsewhere, debugExecutable, isDelivered } from "../../rust/cargo.mjs";

/**
 * The executable with the feature `disk-faults` hangs, sleeps
 * and stops when a file says so: nothing else builds it, and it goes into a folder of its own, so no
 * release and no other test can take it for the real one (`rust-disk-faults.test.ts`).
 */
const FAULT_TARGET_FOLDER = "rust/target/disk-faults";

/** Cargo's arguments for it, in the repository. */
const FAULT_BUILD: readonly string[] = [
  ...["build", "--locked", "--package", "fdash-server", "--manifest-path", "rust/Cargo.toml"],
  ...["--features", "disk-faults", "--target-dir", FAULT_TARGET_FOLDER],
];

export const faultExecutable = (repo: string): string =>
  join(repo, FAULT_TARGET_FOLDER, "debug", basename(debugExecutable(repo)));

/**
 * Builds it after the ordinary debug build and answers whether that worked. In CI its folder begins as a copy of
 * that build, which differs in three crates of fdash only: otherwise cargo would compile every crate a second
 * time. On a developer's machine the folder stays from the last time, and the copy could have many gigabytes.
 */
export async function buildWithFaults(repo: string): Promise<boolean> {
  if (builtElsewhere()) return isDelivered(faultExecutable(repo));
  const folder = join(repo, FAULT_TARGET_FOLDER, "debug");
  // Cargo goes by the times of the files.
  if (process.env.CI !== undefined && !(await exists(folder)))
    await cp(join(repo, "rust/target/debug"), folder, { recursive: true, preserveTimestamps: true });
  return spawnSync("cargo", FAULT_BUILD, { cwd: repo, stdio: "inherit" }).status === 0;
}

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );
