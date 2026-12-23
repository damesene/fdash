# Core benchmarks

`pnpm bench:core` (`tooling/bench/`) measures a core from the outside: time, throughput, memory
and CPU of the operations a user triggers. It exists so the current Node core can be compared with
another implementation of the same contracts, such as a possible Rust core (ADR-0021; owner
decision 2026-12-23 in `docs/decisions-log.md`), with numbers measured the same way on the same
machine.

The suite is a black box. It talks to the core only through the HTTP and WebSocket API of
`@fdash-app/contracts` (route table, request shapes, response schemas, the event stream) and never
imports server code. The one thing it does besides the API is write test data straight into the
roots' folders on disk before a scenario and delete it afterwards (untimed).

It is not part of `pnpm check` (a full run takes about 10 minutes on the 3-core dev machine). Its smoke mode runs in the
process test suite (`tooling/bench/src/bench.process.test.ts`), so the suite cannot rot.

## Running it

```sh
pnpm run typecheck                      # the built server (apps/server/dist), like pnpm measure:startup
pnpm --filter "./plugins/*" build       # optional: the checksum scenario needs plugins/checksum built
flock .test-tmp/heavy.lock pnpm bench:core --label node
```

It writes `.test-tmp/bench/core-<label>-<mode>-<time>.json` (the result file) and a Markdown
summary next to it, prints the summary and exits 1 when a scenario failed. A full run needs about
6 GiB of free disk under `.test-tmp/bench/work` (it checks first and refuses with less than that
plus 2 GiB) and deletes its test data at the end.

| Option                    | Meaning                                                                                                 |
| ------------------------- | ------------------------------------------------------------------------------------------------------- |
| `--smoke`                 | Tiny sizes, one repetition, no warm-up: proves every scenario runs (seconds, not minutes)               |
| `--label <name>`          | Name of the core in the result (`node`, `rust`); default `node`                                         |
| `--reps <n>`              | Measured repetitions of every scenario (default 5, scenarios moving gigabytes or many jobs 3)           |
| `--warmup <n>`            | Unmeasured repetitions before them (default 1)                                                          |
| `--only <id,id>`          | Only these scenarios (ids in the table below)                                                           |
| `--keep`                  | Keep the test data and the configuration folders                                                        |
| `--command "<argv>"`      | The core to start, split at whitespace and run without a shell; default `node apps/server/dist/main.js` |
| `--port <n>`              | Port of a started core (default 18084)                                                                  |
| `--url <origin>`          | Use a core that is already running instead of starting one (see below)                                  |
| `--root id=/dir`          | With `--url`: the folders of two writable roots of that core (twice)                                    |
| `--pid <n>`               | With `--url`: the core's main process, for memory and CPU                                               |
| `--work-dir`, `--out-dir` | Test data (default `.test-tmp/bench/work`) and results (default `.test-tmp/bench`)                      |
| `--compare a.json b.json` | Print a side-by-side table of two result files with B / A per measure                                   |

## Scenarios

Every scenario runs its warm-up repetitions, then the measured ones; the result keeps every sample,
the median and the 95th percentile (nearest rank; with 3 to 5 samples it is the slowest). Times run
from the first request to the answer that ends the operation: the last byte of a response, or the
job's final `job.updated` event on the WebSocket.

| Id                      | What                                                                                                                                                                            | Metrics                                                    |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `cold-start`            | Spawn a fresh core (empty configuration folder) to `GET /health` 200 and to the first complete listing of 10,000 entries; memory right after; SIGTERM to exit (code 0 required) | `healthMs`, `firstListingMs`, `stopMs`, `pssMiB`, `rssMiB` |
| `list-small`            | `GET /fs/list` of a folder with 10,000 empty files                                                                                                                              | `ms`, `bytes`                                              |
| `list-large`            | The same with 100,000 entries                                                                                                                                                   | `ms`, `bytes`                                              |
| `list-large-first-page` | `limit=1000` on the 100,000-entry folder                                                                                                                                        | `ms`, `bytes`                                              |
| `list-large-paged`      | The 100,000-entry folder with `limit=5000`, following `cursor` to the end                                                                                                       | `ms`, `bytes`, `pages`                                     |
| `list-large-filter`     | Server-side name filter (`filter=file-9999`, 11 matches) over the 100,000 entries                                                                                               | `ms`, `bytes`, `matches`                                   |
| `list-large-sorted`     | Server-side sorting: reported unsupported while the listing contract has no sort parameter                                                                                      |                                                            |
| `copy-small-files`      | Copy a folder of 10,000 files of 1 KiB within a root: transfer plan, job, final event                                                                                           | `ms`, `planMs`, `filesPerSecond`                           |
| `copy-big-file`         | Copy one 2 GiB file                                                                                                                                                             | `ms`, `mibPerSecond`                                       |
| `move-within-root`      | Move the 10,000-file folder to another folder of the same root                                                                                                                  | `ms`, `planMs`, `filesPerSecond`                           |
| `move-across-roots`     | Move it to a second root (same disk)                                                                                                                                            | `ms`, `planMs`, `filesPerSecond`                           |
| `delete-small-files`    | Delete the 10,000-file folder (delete plan, job)                                                                                                                                | `ms`, `planMs`, `filesPerSecond`                           |
| `checksum-big-file`     | SHA-256 of a 1 GiB file with the built-in checksum plugin's command (a plugin task job)                                                                                         | `ms`, `mibPerSecond`                                       |
| `download-big-file`     | `GET /fs/content` of the 1 GiB file, bytes counted                                                                                                                              | `ms`, `firstByteMs`, `mibPerSecond`                        |
| `upload-put`            | `PUT /fs/upload` of 512 MiB                                                                                                                                                     | `ms`, `mibPerSecond`                                       |
| `upload-job`            | 512 MiB as an upload job (`POST /jobs/upload`, `PUT /jobs/:id/files/0`, final event)                                                                                            | `ms`, `mibPerSecond`                                       |
| `many-jobs`             | 200 copy jobs of one 1 KiB file each, submitted with 8 requests in flight, all waited for                                                                                       | `ms`, `submitMs`, `jobsPerSecond`, `eventsPerSecond`       |

Every scenario except `cold-start` also gets `coreCpuMs` per repetition: the CPU time of the core's
whole process tree, read before and after the repetition.

File content is random, so a compressing filesystem (ZFS, btrfs) gains nothing. The page cache is
not dropped (that needs root): a file written for a scenario is usually still cached when it is
read, for every core alike. The warm-up repetition evens out the first-run effects.

## Memory and CPU

While the measured repetitions run, the suite samples the core's process tree every 100 ms from
`/proc` (Linux only; elsewhere the result says `memorySupported: false`): the main process it
started and every descendant, found through `/proc/<pid>/task/<pid>/children`. For each process it
reads PSS and RSS from `smaps_rollup` and the CPU time from `stat`.

- **Roles.** The main process is `server`; the Node core's processes are named by their entry
  (`worker`, `plugin-host`, and `plugin-sandbox` for a plugin process started by a worker); any
  other process by its executable name, so another core's processes show up as they are called.
- **Memory** per scenario: `idle` before the first measured repetition, `peak` the largest total
  PSS seen while they ran (and per role its largest values), `after` one second after the last.
  PSS divides shared pages between the processes sharing them, so the PSS of all processes adds up
  to what the core really costs; RSS counts shared pages once per process.
- **CPU** per scenario: `totalMs` is exact for the whole tree (the main process, its live
  descendants and the children they have already reaped); `serverMs` is the main process alone;
  `byRoleMs` comes from the samples, so a process that ends between two samples loses its last
  100 ms.

The cold start reports the memory of the fresh core right after its first listing.

## Result file

`fdash-bench/1` (`tooling/bench/src/result-schema.ts`, a zod schema; `--compare` validates both
files with it). It holds the core (label, the build `version` of `/health`, the API version of the
`welcome` message, the command, the commit of the checkout), the machine (CPU model, cores, RAM,
OS, kernel, Node version, load average before and after, free disk) and per scenario its status
(`ok`, `unsupported` with the reason, `failed` with the error), parameters, metrics with every
sample, memory, CPU and the events received by type. A change that renames or removes a field bumps
the version.

The machine is shared and noisy (the dev machine's load average is 2 to 4 with nothing running):
compare runs made one after the other on the same machine, ideally alternating, and look at ratios.
The Node baseline lives in `docs/benchmarks/` and its numbers in `docs/progress/m6-performance.md`
("Core benchmark baseline").

## Running against another core

A core runs under this suite unchanged when it:

1. serves the HTTP API and the event stream of `@fdash-app/contracts` under `/api/v1` (routes,
   request and response shapes, the CSRF header `x-fdash: 1` on mutating requests, `hello` and
   `welcome` on `WS /api/v1/events`, `job.updated` with the job's final status);
2. reads the deployment variables the suite sets: `FDASH_ROOTS` (`a=<dir>:rw,b=<dir>:rw`),
   `FDASH_CONFIG` (a `fdash.yaml` path in a fresh, empty folder per start; the file does not
   exist), `FDASH_HOST`, `FDASH_PORT` and `FDASH_LOG_LEVEL`;
3. exits with code 0 within 10 s of SIGTERM;
4. offers the built-in checksum plugin's command `checksum.sha256` (otherwise that scenario is
   reported unsupported, not failed).

Start it with `--command`, for example
`pnpm bench:core --label rust --command "target/release/fdash-server"`; the suite starts it once
per cold start and once for the other scenarios, in its own process group. Run the core directly
(not through a shell or a wrapper script), so its main process is the one the suite samples.

A core that runs elsewhere (another machine, a container) can be attached instead:
`pnpm bench:core --url http://127.0.0.1:9000 --root a=/srv/a --root b=/srv/b --pid 1234`. The two
folders must be writable roots of that core, with ids `a` and `b`, reachable from the suite's
machine (it writes the test data there). Without `--pid` memory and CPU are not reported, and
there is no cold start.

Then compare: `pnpm bench:core --compare docs/benchmarks/baseline-node-2026-12-23.json
.test-tmp/bench/core-rust-full-<time>.json`.

## Known gaps

- The Node core's local provider returns a whole folder whatever `limit` asks for, so
  `list-large-first-page` and `list-large-paged` measure a whole listing there; a core that pages
  answers them faster.
- The web client's own work (rendering, sorting, filtering in web-core) is not measured: this is a
  core benchmark. The desktop app's memory is in `docs/progress/m6-performance.md` ("Desktop").
- Both roots of a started core are folders on one filesystem, so `move-across-roots` measures a
  rename like `move-within-root`; a move to another disk (copy and delete) is not measured yet.
- Plugin hosts start on first use and stay for 5 minutes, so scenarios after `checksum-big-file`
  include an idle plugin host in their memory.
