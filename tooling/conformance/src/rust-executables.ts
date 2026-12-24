/**
 * Cargo's arguments for the executables of the suite. The one with the feature `disk-faults` hangs, sleeps
 * and stops when a file says so: nothing else builds it, and it goes into a folder of its own, so no
 * release and no other test can take it for the real one (`rust-disk-faults.test.ts`).
 */
export const FAULT_TARGET_FOLDER = "rust/target/disk-faults";

const BUILD = ["build", "--locked", "--package", "fdash-server", "--manifest-path", "rust/Cargo.toml"];

/** The builds a run needs, one after another in the repository. */
export function cargoBuilds(faults: boolean): readonly (readonly string[])[] {
  const withFaults = [...BUILD, "--features", "disk-faults", "--target-dir", FAULT_TARGET_FOLDER];
  return faults ? [BUILD, withFaults] : [BUILD];
}
