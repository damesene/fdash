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

It measures a core of the repository as it ships: the Rust core in its release build, which it makes first, or
with `--core node` the Node core. Before the first start it bundles the output of `tsc -b` into
one module per process ("Runtime bundles" in [architecture.md](architecture.md)) with the code that
stages the Docker image, next to the built-in plugins, and starts that. The unbundled `tsc` output
loads hundreds of modules in every process, which dominates scenarios that start many workers, so
it says little about the product; `--core node --runtime tsc` still measures it.

It is not part of `pnpm check` (a full run takes about 10 minutes on the 3-core dev machine). Its smoke mode runs in the
process test suite (`tooling/bench/src/bench.process.test.ts`), so the suite cannot rot.

## Running it

```sh
pnpm run typecheck                      # the compiled core the bundle is made of
pnpm --filter "./plugins/*" build       # optional: the plugin scenarios need them
flock .test-tmp/heavy.lock pnpm bench:core                # the Rust core; --core node for the Node core
```

It writes `.test-tmp/bench/core-<label>-<mode>-<time>.json` (the result file) and a Markdown
summary next to it, prints the summary and exits 1 when a scenario failed. A full run needs about
6 GiB of free disk under `.test-tmp/bench/work` (it checks first and refuses with less than that
plus 2 GiB) and deletes its test data at the end.

| Option                    | Meaning                                                                                       |
| ------------------------- | --------------------------------------------------------------------------------------------- |
| `--smoke`                 | Tiny sizes, one repetition, no warm-up: proves every scenario runs (seconds, not minutes)     |
| `--label <name>`          | Name of the core in the result; by default that of `--core`                                   |
| `--reps <n>`              | Measured repetitions of every scenario (default 5, scenarios moving gigabytes or many jobs 3) |
| `--warmup <n>`            | Unmeasured repetitions before them (default 1)                                                |
| `--only <id,id>`          | Only these scenarios (ids in the table below)                                                 |
| `--keep`                  | Keep the test data and the configuration folders                                              |
| `--core <rust\|node>`     | The core of the repository to measure (default `rust`)                                        |
| `--runtime <bundle\|tsc>` | With `--core node`: as it ships (default) or the unbundled output of `tsc -b`                 |
| `--command "<argv>"`      | Another core to start, split at whitespace and run without a shell; not with `--core`         |
| `--port <n>`              | Port of a started core (default 18084)                                                        |
| `--url <origin>`          | Use a core that is already running instead of starting one (see below)                        |
| `--root id=/dir`          | With `--url`: the folders of two writable roots of that core (twice)                          |
| `--pid <n>`               | With `--url`: the core's main process, for memory and CPU                                     |
| `--work-dir`, `--out-dir` | Test data (default `.test-tmp/bench/work`) and results (default `.test-tmp/bench`)            |
| `--matrix`                | Compare cores in alternating rounds, see "Comparing the cores" below                          |
| `--compare a.json b.json` | Print a side-by-side table of two result files with B / A per measure                         |

## Scenarios

Every scenario runs its warm-up repetitions, then the measured ones; the result keeps every sample,
the median and the 95th percentile (nearest rank; with 3 to 5 samples it is the slowest). Times run
from the first request to the answer that ends the operation: the last byte of a response, or the
job's final `job.updated` event on the WebSocket.

| Id                      | What                                                                                                                                                                                                                               | Metrics                                               |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `cold-start`            | Spawn a fresh core (empty configuration folder) to `GET /health` 200 and to the first complete listing of 10,000 entries; memory right after; SIGTERM to exit (code 0 required)                                                    | `healthMs`, `firstListingMs`, `stopMs`, memory in MiB |
| `worker-start`          | Start of a job worker alone, as the core's pool starts it, to its first message (`ready`); 20 repetitions                                                                                                                          | `firstMessageMs`                                      |
| `list-small`            | `GET /fs/list` of a folder with 10,000 empty files                                                                                                                                                                                 | `ms`, `bytes`                                         |
| `list-large`            | The same with 100,000 entries                                                                                                                                                                                                      | `ms`, `bytes`                                         |
| `list-large-first-page` | `limit=1000` on the 100,000-entry folder                                                                                                                                                                                           | `ms`, `bytes`                                         |
| `list-large-paged`      | The 100,000-entry folder with `limit=5000`, following `cursor` to the end                                                                                                                                                          | `ms`, `bytes`, `pages`                                |
| `list-large-filter`     | Server-side name filter (`filter=file-9999`, 11 matches) over the 100,000 entries                                                                                                                                                  | `ms`, `bytes`, `matches`                              |
| `list-large-sorted`     | Server-side sorting: reported unsupported while the listing contract has no sort parameter                                                                                                                                         |                                                       |
| `copy-small-files`      | Copy a folder of 10,000 files of 1 KiB within a root: transfer plan, job, final event                                                                                                                                              | `ms`, `planMs`, `filesPerSecond`                      |
| `copy-big-file`         | Copy one 2 GiB file                                                                                                                                                                                                                | `ms`, `mibPerSecond`                                  |
| `move-within-root`      | Move the 10,000-file folder to another folder of the same root                                                                                                                                                                     | `ms`, `planMs`, `filesPerSecond`                      |
| `move-across-roots`     | Move it to a second root (same disk)                                                                                                                                                                                               | `ms`, `planMs`, `filesPerSecond`                      |
| `delete-small-files`    | Delete the 10,000-file folder (delete plan, job)                                                                                                                                                                                   | `ms`, `planMs`, `filesPerSecond`                      |
| `checksum-big-file`     | SHA-256 of a 1 GiB file with the built-in checksum plugin's command (a plugin task job)                                                                                                                                            | `ms`, `mibPerSecond`                                  |
| `download-big-file`     | `GET /fs/content` of the 1 GiB file, bytes counted                                                                                                                                                                                 | `ms`, `firstByteMs`, `mibPerSecond`                   |
| `upload-put`            | `PUT /fs/upload` of 512 MiB                                                                                                                                                                                                        | `ms`, `mibPerSecond`                                  |
| `upload-job`            | 512 MiB as an upload job (`POST /jobs/upload`, `PUT /jobs/:id/files/0`, final event)                                                                                                                                               | `ms`, `mibPerSecond`                                  |
| `many-jobs`             | 200 copy jobs of one 1 KiB file each, submitted with 8 requests in flight, all waited for                                                                                                                                          | `ms`, `submitMs`, `jobsPerSecond`, `eventsPerSecond`  |
| `thumbnails`            | Thumbnails (128 px) of a folder made by the renditions plugin, 6 at a time: 8 photos of 12 megapixels, 8 with a camera's own thumbnail, 4 PNG, 4 WebP, one photo of 24 megapixels                                                  | `ms`, `picturesPerSecond`, `bytes`                    |
| `zip-list`              | A folder of 50,000 entries in a ZIP archive, when the plugin has to start and again                                                                                                                                                | `firstMs`, `laterMs`, `bytes`                         |
| `zip-pack`              | Pack 5,000 files of 64 KiB (they compress to about half) into a ZIP archive                                                                                                                                                        | `ms`, `mibPerSecond`                                  |
| `zip-unpack`            | Unpack such an archive                                                                                                                                                                                                             | `ms`, `mibPerSecond`                                  |
| `plugin-start-<id>`     | `checksum`, `archive-zip`, `renditions`: a call that needs the plugin's process and gives it next to nothing to do, without compiled plugins on disk and with them. The memory after it is that of the core with this plugin alone | `firstMs`, `laterMs`                                  |
| `plugins-at-rest`       | All three started once; the memory after it is the figure                                                                                                                                                                          | `ms`                                                  |

A repetition counts only when its result is right. After the timed part the suite compares what the job
left on disk with the source, byte by byte (copies, moves, uploads, the 200 small jobs), looks that a
deleted or moved source is gone, and checks the checksum and the downloaded bytes. What the core
answered, without times and ids, is kept as a digest (`answer` in the result): every repetition must
give the same one, and in a comparison every core. A wrong result fails the scenario.

Every scenario except `cold-start` and `worker-start` also gets `coreCpuMs` per repetition: the CPU time of the core's
whole process tree, read before and after the repetition.

File content looks random and is the same in every run, so a compressing filesystem (ZFS, btrfs) gains nothing. The page cache is
not dropped (that needs root): a file written for a scenario is usually still cached when it is
read, for every core alike. The warm-up repetition evens out the first-run effects.

## Memory and CPU

While the measured repetitions run, the suite samples the core's process tree every 100 ms: the
main process it started and every descendant. How depends on the operating system (elsewhere than on
Linux and Windows the result says `memorySupported: false`):

- **Linux**: from `/proc`. Descendants through `/proc/<pid>/task/<pid>/children`, PSS and RSS from
  `smaps_rollup`, the CPU time from `stat`. The kernel lists a child under the thread that started it, so
  the children of every thread are read: a server with a thread pool starts them on any. A child
  between fork and exec (`PF_FORKNOEXEC` in `stat`) still has its parent's command line and memory:
  the tree is read again, up to five times, and after that the child is `starting-or-exiting` until a
  later sample reads what it started. A core whose children never exec would keep that role.
- **Windows**: through one helper process for the whole run (`tooling/bench/windows/process-sampler.ps1`,
  started before the first core). It puts the core into a job object without limits, which every
  child joins by itself, and reads its members with one system call.

The memory figures have their own names, because the two systems count shared pages differently:

| Figure              | System  | Fields                                         | What it counts                                                                                        |
| ------------------- | ------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| PSS                 | Linux   | `pssKiB`, `pssMiB`                             | Resident private pages plus the process's share of the shared ones; the main figure                   |
| RSS                 | Linux   | `rssKiB`, `rssMiB`                             | Every resident page, shared ones once per process                                                     |
| Private working set | Windows | `privateWorkingSetKiB`, `privateWorkingSetMiB` | Resident private pages only, Task Manager's "Memory"; the main figure, the closest Windows has to PSS |
| Private bytes       | Windows | `privateBytesKiB`, `privateBytesMiB`           | Private memory committed, resident or not                                                             |

The private working set leaves out shared pages (the program file, system libraries), so it is
lower than PSS for the same core. `--compare` never sets one against the other: it says that the
memory is not comparable and leaves the ratio empty. Compare memory between runs on the same system.

- **Roles.** The main process is `server`; a process with a job's argument (`--fdash-job=`) is a
  `worker`; the Node core's processes are named by their entry (`worker`, `plugin-host`, and `plugin-sandbox` for a plugin process started by a worker); any
  other process by its executable name, so another core's processes show up as they are called.
- **Memory** per scenario: `idle` before the first measured repetition, `peak` the largest totals
  seen while they ran (and per role its largest values), `after` one second after the last. PSS
  divides shared pages between the processes sharing them, so the PSS of all processes adds up to
  what the core really costs; RSS counts shared pages once per process.
- **CPU** per scenario: `totalMs` is exact for the whole tree (the main process, its live
  descendants and the children that have ended; on Windows from the job object); `serverMs` is the
  main process alone; `byRoleMs` comes from the samples, so a process that ends between two samples loses its last
  100 ms.

The cold start reports the memory of the fresh core right after its first listing.

## Result file

`fdash-bench/1` (`tooling/bench/src/result-schema.ts`, a zod schema; `--compare` validates both
files with it). It holds the core (label, the build `version` of `/health`, the API version of the
`welcome` message, what was measured (`runtime`: `bundle`, `tsc`, `command` or `attached`), the
form of each built-in plugin with server code (`plugins`: `javascript` or `wasm`, read from the manifests the core
was started with), the command, the commit of the checkout), the machine (CPU model, cores, RAM, OS, kernel, Node version,
load average before and after, free disk) and per scenario its status
(`ok`, `unsupported` with the reason, `failed` with the error), parameters, metrics with every
sample, memory, CPU and the events received by type. A change that renames or removes a field bumps
the version.

The machine is shared and noisy (the dev machine's load average is 2 to 4 with nothing running):
compare runs made one after the other on the same machine, ideally alternating, and look at ratios.
`--compare` says when the two results measured different runtimes, or plugins in different forms.

The Node baseline lives in `docs/benchmarks/` and its numbers in `docs/progress/m6-performance.md`
("Core benchmark baseline"). **The baseline of 2026-12-23 measured the `tsc` output, not the shipped
bundle** (its result has no `runtime` field), so it is unfair to the product, most of all in
`many-jobs`. Do not compare another core with it; it is replaced by a baseline of the bundle.

**Results of 2026-12-24**, the Node core against the Rust core on Windows and Linux, from which the owner chose the Rust core
(ADR-0021, ADR-0043): [benchmarks/cores-2026-12-24](benchmarks/cores-2026-12-24/README.md).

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
`pnpm bench:core --label other --command "/opt/other/fdash-server"`; the suite starts it once
per cold start and once for the other scenarios, in its own process group. Run the core directly
(not through a shell or a wrapper script), so its main process is the one the suite samples.

A core that runs elsewhere (another machine, a container) can be attached instead:
`pnpm bench:core --url http://127.0.0.1:9000 --root a=/srv/a --root b=/srv/b --pid 1234`. The two
folders must be writable roots of that core, with ids `a` and `b`, reachable from the suite's
machine (it writes the test data there). Without `--pid` memory and CPU are not reported, and
there is no cold start.

Then compare: `pnpm bench:core --compare docs/benchmarks/baseline-node-2026-12-23.json
.test-tmp/bench/core-rust-full-<time>.json`.

## Comparing the cores

`--matrix` compares cores on one machine (docs/progress/rust-plan.md, I). It is the only way to
compare that alternates the cores, so use it instead of two runs and `--compare`:

```sh
pnpm run typecheck && pnpm exec turbo run build --filter="./plugins/*"
pnpm bench:core --matrix --smoke    # a few minutes with the build of the Rust core: does everything run?
pnpm bench:core --matrix            # the comparison: an idle machine, about 6 GiB of free disk
```

| Core (`--cores`)   | Server               | Worker | Response validation |
| ------------------ | -------------------- | ------ | ------------------- |
| `node`             | Node, shipped bundle | Node   | on, always          |
| `rust-node-worker` | Rust, release build  | Node   | on                  |
| `rust`             | Rust, release build  | Rust   | on                  |
| `rust-unvalidated` | Rust, release build  | Rust   | off, as it ships    |

On Linux without Rust and Node installed, a container measures; everything is built into its image, so
starting it only measures:

```sh
docker build -f tooling/bench/Dockerfile -t fdash-bench .
docker run --rm --init -v fdash-bench:/bench fdash-bench            # results in the volume, /bench/out
```

The first core is the one the others are measured against. `rust` does the same work as Node and is
compared first; `rust-unvalidated` shows what the validation costs (ADR-0040).

- **Order.** Every core runs the whole suite once per round; each round begins one core later. With the
  default, as many rounds as cores, each core runs once at every place. Between two runs the disk is
  flushed (Linux) and the machine rests 5 s.
- **Repetitions.** One warm-up and 3 measured ones per run, so 12 samples of each core. `--rounds`,
  `--reps`, `--warmup` and `--only` change that for every core alike.
- **The same for all.** The data, the ports, the variables, the Node executable, the plugins and the
  plugin host. Variables `FDASH_*` of the shell do not reach a core.
- **Builds.** The suite builds both itself: the Node bundle from the output of `tsc -b`, the Rust core
  with `pnpm build:rust` (release profile). `--rust-binary <file>` takes a finished release build.
- **Result.** `.test-tmp/bench/matrix-<mode>-<time>/` holds the result of every run and the table as
  `matrix.md` and `matrix.json`: medians of all samples with the lowest and highest, and the ratio to
  the first core. The start of the executable stands on lines of its own. Memory comes with and without
  plugin processes; the details list every role. `matrix.md` names the form of every core's plugins, because a plugin in
  WebAssembly under one core and in JavaScript under another are two programs.
- **Failures.** A core that failed a scenario in one round, or answered something else than the first
  one, gets **failed** instead of a figure, the reason stands at the top, and the command exits 1.
- **Noise.** `--cores node,node` runs one core as two: the ratio it shows is the noise of the machine.

## Plugins as WebAssembly

Two more cores compare the same plugins in three forms (ADR-0042): `rust` runs them as
JavaScript in Node (with `--javascript-plugins`, see below), `rust-wasm-node` as WebAssembly in Node (jco), `rust-wasm-host` as the same
WebAssembly in another program that is started in Node's place (wasmtime). The first two show what the
rewrite gives, the last two what the runtime gives. They run only when `--cores` names them:

| Option                       | Meaning                                                                                           |
| ---------------------------- | ------------------------------------------------------------------------------------------------- |
| `--wasm-plugins <dir>`       | Plugin packages, a folder per id, that take the place of the built-in ones of the same id         |
| `--javascript-plugins <dir>` | The same for all other cores: the JavaScript form of the plugins that ship in Rust                |
| `--wasm-host <file>`         | The program for `rust-wasm-host`                                                                  |
| `--wasm-cache <dir>`         | Where that program keeps compiled plugins; **emptied** before every `firstMs` of `plugin-start-*` |

```sh
pnpm bench:core --matrix --cores rust,rust-wasm-node,rust-wasm-host --wasm-plugins <dir> \
  --javascript-plugins <dir> --wasm-host <file> --wasm-cache <dir> --only checksum-big-file,thumbnails,zip-list,zip-pack,zip-unpack,plugin-start-archive-zip,plugin-start-checksum,plugin-start-renditions,plugins-at-rest
```

`archive-zip`, `checksum` and `renditions` ship in Rust. `node tooling/rust-plugins/build-javascript.mjs` builds their JavaScript forms, kept until this
comparison is done, into `node_modules/.cache/fdash-plugins/javascript`: give that folder as `--javascript-plugins`.
The cores with WebAssembly plugins take the built-in one, or the one of `--wasm-plugins`. The Rust core runs a
WebAssembly plugin in wasmtime by itself, so `rust-wasm-node` and `--wasm-host` need an older one with `--rust-binary`
(2c384b34, ADR-0042).

A plugin given in one form only runs in that form in all three, so its scenarios compare nothing. Peak and later
memory count the core's whole process tree; the details list `plugin-host` and `plugin-sandbox` apart.

## Known gaps

- A process that lives shorter than the 100 ms between two samples can be missing in the memory figures.
  Rust workers of small jobs do, so their memory in `many-jobs` is a lower bound; CPU is exact. A
  smoke run repeats `copy-small-files` (up to 20 times, outside its metrics) until a sample saw its worker.

- The Node core's local provider returns a whole folder whatever `limit` asks for, so
  `list-large-first-page` and `list-large-paged` measure a whole listing there; a core that pages
  answers them faster.
- The web client's own work (rendering, sorting, filtering in web-core) is not measured: this is a
  core benchmark. The desktop app's memory is in `docs/progress/m6-performance.md` ("Desktop").
- Both roots of a started core are folders on one filesystem, so `move-across-roots` measures a
  rename like `move-within-root`; a move to another disk (copy and delete) is not measured yet.
- Plugin hosts start on first use and stay for 5 minutes, so scenarios after `checksum-big-file`
  include an idle plugin host in their memory. The plugin scenarios run last and end the processes themselves.
