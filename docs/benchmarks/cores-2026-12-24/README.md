# The Node core against the Rust core, 2026-12-24

The results the owner decided from ([ADR-0043](../../adr/0043-the-core-is-written-in-rust.md)), made with
`pnpm bench:core --matrix`; [benchmarks.md](../../benchmarks.md) explains the scenarios and the memory figures. The files are the
`matrix.md` and `matrix.json` of each run; only the path of the checkout is replaced by `<repository>`.

| File                    | Run (UTC)    | Cores                              | What                               |
| ----------------------- | ------------ | ---------------------------------- | ---------------------------------- |
| `windows-listings`      | `...-113914` | `node`, `rust`, `rust-unvalidated` | Listings and `many-jobs`, 3 rounds |
| `linux-listings`        | `...-114706` | the same                           | The same                           |
| `linux-listings-pinned` | `...-115451` | the same                           | The same, pinned                   |
| `linux-all`             | `...-121049` | `node`, `rust-unvalidated`         | Every scenario, 2 rounds           |
| `windows-all`           | `...-122056` | the same                           | The same                           |

Every round has one warm-up and 3 measured repetitions, and the cores alternate.

- **Counterparts.** The first three ran in this order from one script, and in each group a run started within 6 seconds
  of the end of the one before. All of them measured commit `2c384b34`, from which the bench image was built too. That commit is
  from before the Rust commits were squashed: it is on the branch `rust-core`, not in the history of `dev`.
- **Executables.** Windows: 17.3 MB, SHA-256 `9ee7fb69...`. Linux: 16.0 MB, SHA-256 `2761efd0...`. The full sums are in the files.
- **Machine.** One computer for both systems: AMD Ryzen 7 9800X3D, 16 threads, Windows 11 Pro, Node 26.15.1. **Linux is a container
  in WSL2** (kernel 6.6.87.2), not native Linux.
- **Unvalidated** (`rust-unvalidated`) is the Rust core as it ships: it does not check its own responses against the schemas. `rust` checks them
  as the Node core always does, so it is the fairer comparison (ADR-0040, 7). The runs of every scenario have only the unvalidated one.
- **Pinned** means that the container had two processors (`--cpuset-cpus 0,2`), shared by the core and the
  benchmark's client. The file itself does not say so and still names 16 cores.

## How to read it

- **Linux exaggerates.** WSL2 makes hand-offs between threads dear, which hurts Node: pinned to two processors, its listing of
  100,000 entries takes 722 ms instead of 3,840 ms. The pinned run is the more careful comparison of the listings. Native Linux was not measured.
- **No gain where a plugin works:** `checksum-big-file` runs plugin code in Node under both cores (0.99x on Windows, 1.02x on Linux).
- **Small gains on Windows** in `upload-job` (0.89x), `upload-put` (0.79x) and `download-big-file` (0.73x); the ranges of both uploads
  overlap.
- **Validation costs memory:** in the listings on Linux the validating Rust core peaks at 325 to 331 MiB, for the filter at 0.86x of Node.
- Peaks of memory in `many-jobs` are a lower bound for Rust, because its workers live shorter than the time between two samples.
- The Rust server with the Node worker (`rust-node-worker`) was not part of these runs.

## The earlier runs

The runs of the same morning measured an older executable (Windows SHA-256 `226fbe2e...`, Linux `3f968499...`). They are not kept here, because the code
they measured was changed because of them. On Windows its **listings were slower than Node's**; the listing was then rewritten to look up items by name:

| Windows, medians           | Node core | Older Rust core, validated | Older Rust core, unvalidated |
| -------------------------- | --------- | -------------------------- | ---------------------------- |
| Listing of 10,000 entries  | 73.9 ms   | 133 ms (1.80x)             | 123 ms (1.66x)               |
| Listing of 100,000 entries | 611 ms    | 2,219 ms (3.63x)           | 2,100 ms (3.44x)             |
| The same, filter by name   | 480 ms    | 2,036 ms (4.24x)           | 2,030 ms (4.23x)             |

On Linux the older executable was already faster than Node in the listings (258 against 3,822 ms for 100,000 entries, not pinned).
