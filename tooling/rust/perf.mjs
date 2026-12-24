// The timing tests of the Rust core (docs/testing.md "Timing tests"), the second part of `pnpm test:perf`:
// the tests that `cargo test` skips and whose module is called `timing`, one at a time, in an optimised
// build. It answers at once while no input changed (`run-cargo.mjs`).
import { runCargo } from "./run-cargo.mjs";

const PROFILE = ["--profile", "timing", "--locked", "--quiet"];
/** `--show-output`: the measured values, which a change of a limit needs. */
const ALONE = ["--ignored", "--test-threads", "1", "--show-output"];
const ADAPTERS = ["--package", "fdash-adapters"];

await runCargo("rust-timing", [
  // The other process of the tests of the link; `cargo test --test` builds no examples.
  ["build", ...PROFILE, ...ADAPTERS, "--example", "pipe_peer"],
  // Their other skipped tests are helpers, hence the filter.
  [
    ...["test", ...PROFILE, "--no-fail-fast", ...ADAPTERS],
    ...["--test", "vfs", "--test", "server", "--test", "link"],
    ...["--", ...ALONE, "timing::"],
  ],
  ["test", ...PROFILE, "--package", "fdash-server", "--test", "timing", "--", ...ALONE],
]);
