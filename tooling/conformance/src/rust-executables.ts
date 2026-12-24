/**
 * The executable with the feature `disk-faults` hangs, sleeps
 * and stops when a file says so: nothing else builds it, and it goes into a folder of its own, so no
 * release and no other test can take it for the real one (`rust-disk-faults.test.ts`).
 */
export const FAULT_TARGET_FOLDER = "rust/target/disk-faults";

/** Cargo's arguments for it, in the repository. */
export const FAULT_BUILD: readonly string[] = [
  ...["build", "--locked", "--package", "fdash-server", "--manifest-path", "rust/Cargo.toml"],
  ...["--features", "disk-faults", "--target-dir", FAULT_TARGET_FOLDER],
];
