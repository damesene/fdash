# M6 performance pass (m6-plan items 12 and 13 M5-19)

Measured on 2026-12-23 on the 3-core dev machine, each measurement under
`flock .test-tmp/heavy.lock`. The machine is shared: its load average stays at 2 to 4 with none of
these commands running, so absolute times vary by about 20 percent between runs. Ratios against a
baseline measured in the same run are the stable figures, and they are what the timing tests
assert.

## 1. File bytes between processes (owner request)

`StreamTransport` (ADR-0014, framing G16) against a bare pipe, 1 GiB in each direction. "bench" is
a script that runs the fixtures of `stream-transport.perf.test.ts` three times in a row; "vitest" is
the test itself.

| Tree                                         | Harness              | Child to parent                                     | Parent to child                                     |
| -------------------------------------------- | -------------------- | --------------------------------------------------- | --------------------------------------------------- |
| dev before this pass (08112555)              | bench                | 0.66 to 0.82 s, bare 0.41 to 0.46 s (1.6 to 1.9x)   | 1.42 to 1.65 s, bare 0.47 to 0.70 s (2.8 to 3.2x)   |
| dev before this pass                         | vitest (coordinator) | under 3x                                            | 1.68 to 1.78 s, bare 0.46 to 0.47 s (3.7x, fails)   |
| before G16 (8d8034ef^1)                      | bench                | 0.44 to 0.52 s (1.3 to 1.5x)                        | 0.75 to 0.86 s (1.2 to 1.5x)                        |
| before G16, contracts preloaded in the child | bench                | 0.59 to 0.76 s (1.5 to 2.1x)                        | 1.47 to 1.64 s (2.2 to 3.1x)                        |
| after, new harness                           | bench                | 0.43 to 0.52 s, bare 0.41 to 0.48 s (1.0 to 1.1x)   | 0.40 to 0.43 s, bare 0.43 to 0.65 s (0.8 to 0.95x)  |
| before G16, new harness                      | bench                | 0.33 to 0.34 s, bare 0.30 to 0.36 s (1.0 to 1.1x)   | 0.65 to 0.81 s, bare 0.47 to 0.55 s (1.4 to 1.6x)   |
| after                                        | vitest, 5 runs       | 0.49 to 0.54 s, bare 0.46 to 0.50 s (at most 1.11x) | 0.41 to 0.43 s, bare 0.46 to 0.57 s (0.72 to 0.91x) |

**Was G16 slower?** Not its code: the framing makes no extra copy (the decoder hands on views, as
before). Since G16, `stream-transport.ts` imports `@fdash-app/contracts`, so the test's child loads
the zod schemas and its heap grows from about 4 MB to about 11 MB. The child reads its pipe through
a file stream, which allocated a 1 MiB buffer for every read (a read returns at most about 200 KiB)
and copied the short result; that churn triggers about 25 full garbage collections per GiB, and
each costs more with the bigger heap. The tree before G16 with the contracts preloaded in its child
shows the same times as dev did. Production workers and plugin processes always load the contracts,
so they paid this cost before G16 too.

**What changed** (`packages/adapters-node/src/process/`):

- `PipeReadStream` replaces the child's `fs.createReadStream`: thread pool reads (a socket on the
  descriptor needs `--allow-net` under the permission model) into the free part of a shared 2 MiB
  slab, handed on as views (one allocation per several reads, no copy), and the next read starts
  before a chunk is handed on, so the thread pool reads while the chunk is parsed. Reads ask for
  256 KiB: `child_process` "pipes" are Unix socket pairs on Linux and hold about 200 KiB.
- On Windows the pipes are named pipes, where one read can return a whole write, so reads there ask
  for a full frame with its header (1 MiB + 8 bytes, 4 MiB slab). Measured 2026-12-23 on the Windows
  workstation, fastest of three runs, five and three repeats: parent to child 0.51 to 0.67 s before
  (bare 0.23 to 0.31 s, about 2x; the test's 0.5 s floor had hidden it), 0.23 to 0.24 s after (bare
  0.20 to 0.21 s, at most 1.2x); child to parent as fast as the bare pipe.
- A frame's header and payload leave in one vectored write (`cork`/`uncork`) instead of two system
  calls (on a file stream, two thread pool round trips with the pipe empty in between).
- The fixtures send views of one pattern buffer (64 KiB segment n holds n % 251), as the bare-pipe
  baseline sends one buffer; before, each MiB was a fresh `Buffer.alloc`, which measured the
  allocator. The integrity check (first and last byte of every piece against its offset) is
  unchanged.
- `MAX_SLOWDOWN` 3 to 1.5 (measured at most 1.11; the negative control, base64 in JSON, stays about
  10x).

Steps on the way, parent to child in the bench: cork alone and a 64 KiB read size 0.90 to 1.00 s;
plus the slab 0.73 to 0.78 s; plus read-ahead 0.65 to 0.74 s; plus 256 KiB reads 0.40 to 0.43 s.

**Other byte paths** (read, not measured end to end; there is no HTTP throughput test):

- Download jobs (worker to server to response): the server reads the worker's pipe as a socket in
  its event loop (no thread pool); `IncomingQueue` hands views to `startStream`, whose
  `Readable.from` passes them to the response without copying. Same frames, same fix for the
  sender's header write.
- Uploads (`PUT /jobs/:id/files/:index`): each HTTP chunk (up to 64 KiB) becomes one frame to the
  worker, which writes it with `handle.write`; no copies, one thread pool write per chunk.
- Plugin task reads (`task-files.ts`): `readLocalFile` reads 256 KiB chunks and `pumpToStream`
  writes each as a frame; the sandbox receives through `PipeReadStream` now.
- `writeFile` content (`write-file-wire.ts`): one write per operation, split into 1 MiB frames.

## 2. Large folders, many jobs, plugin hosts, memory

### Folders of 10,000 and 100,000 entries

| Measure                                                        | Before                                                      | After                                     |
| -------------------------------------------------------------- | ----------------------------------------------------------- | ----------------------------------------- |
| Type to filter, 100,000 names, substring query (one keystroke) | 1,190 ms                                                    | 10 ms (1.5 to 2x a lower-case `includes`) |
| Type to filter, 100,000 names, word-start query ("ho ph")      | 1,140 ms                                                    | 50 ms (about 7x a lower-case `includes`)  |
| Sort by extension, 100,000 names (script)                      | 283 ms                                                      | 238 ms (name sort 137 ms)                 |
| Listing pages joined with `push(...page)`                      | stack overflow above about 125,000 entries                  | fixed                                     |
| Plugin `files.list-dir` of a 100,000-entry folder (100 pages)  | 100 full listings                                           | 1                                         |
| HTTP listing of 100,000 entries                                | 1.6 to 1.7 s, 2.1x plain readdir and lstat (0.78 to 0.81 s) | unchanged                                 |
| `pnpm measure:startup`: health, first 10,000 listing, exit     | 618, 830, 30 ms (budgets 2000, 2500, 1000)                  | unchanged                                 |

- The name filter (domain and web-core, the same code) prepares a query once (`nameFilter`) and
  decides printable ASCII names on a fast path (lower case and character codes), which gives the
  same result as the Unicode path; a property test compares both.
- The HTTP listing's cost per run (profile): lstat about 230 ms of CPU, zod response validation
  about 140 ms, JSON serialisation about 70 ms, garbage collection about 180 ms. The response
  validation is principle 6 and stays.
- Timing tests added, each against a baseline in the same run: the 100,000-entry HTTP listing at
  most 4x plain readdir and lstat (measured 2.1), the view sort at most 3x a plain collator sort of
  30,000 names (measured 1.1 to 1.2), the filter at most 20x a lower-case substring test (measured
  1.5 to 7.3; the code before was about 100x).

### Many jobs, plugin hosts, memory proportional to activity

- Progress is throttled at the source (250 ms per job: executor, plugin tasks, uploads; steps flushed
  every 500 ms), so at most about 24 progress events per second reach a client with the default
  concurrency (4 jobs). The jobs list now looks a job up by id once per build instead of a `find`
  per row.
- Job workers exist only while their job runs (one process per job, it exits at the end; the pool
  keeps none idle). Plugin hosts start on their first call and stop after `idleShutdownMinutes`
  (5) without calls; a host above 600 MB RSS is recycled between calls (`plugin-memory-recycling`).
- `pnpm measure:plugin-memory`: a minimal plugin host takes RSS 76.7 MiB, PSS 47.8 MiB, USS 40.5 MiB
  (ADR-0003 estimated about 44 MiB PSS).

### Found and not changed (each needs a design decision or more work than a fix)

- Every finished job invalidates every folder listing on screen (`use-jobs.ts`), whatever it
  touched: many jobs finishing in a large folder re-list it each time. Narrowing it needs the
  folders a job touched (also wanted for "Job detail").
- `job.updated` carries the job's whole plan (a copy of 50,000 files sends 50,000 operations in
  each status event), validated and serialised per connection; `GET /jobs` returns up to 500
  finished jobs with their plans. A summary DTO with the plan on request would change the API.
- The web panel formats every row (`toFileListRow`, `resolveFileType` per row against every plugin
  file type) on each listing change, not only the visible rows; the shell re-renders on every cursor
  move and job event and rebuilds the jobs model then.
- `GET /fs/list` requests during type to filter while a folder loads list the whole folder on the
  server for each keystroke.
- On macOS the plugin host memory check spawns `ps` after each call that leaves a host idle.
- A WebAssembly plugin process compiles jco's bindings generator on every start, and V8 optimises it
  in the background: in the WebAssembly half of `plugin-tasks.process.test.ts` that optimisation
  was 8.5 of 26 s of CPU, for processes that live for seconds.

## 3. `pnpm check` time (M5-19)

| Run                   | Total   | typecheck | ESLint  | Vitest  | perf   | Load at start |
| --------------------- | ------- | --------- | ------- | ------- | ------ | ------------- |
| Before (12:25)        | 172.3 s | 2.9 s     | 116.4 s | 138.2 s | 29.3 s | 2.1           |
| After (13:03)         | 132.5 s | 4.6 s     | 103.7 s | 108.5 s | 19.0 s | 3.3           |
| After, loaded (13:08) | 142.3 s | 2.9 s     | 116.8 s | 118.0 s | 19.4 s | 6.7           |

The gate is CPU-bound: ESLint and Vitest run side by side on 3 cores. The loaded run used 282 s user
and 58 s system CPU. On their own: the process suite 66 s wall and 166 s CPU before, 51 s and 123 s
after (built entries), less again with `--liftoff-only`; unit, web and node 36 s and 96 s; ESLint
57 s and 88 s, of which TypeScript's checker is 37 s on its main thread (it type-checks the whole
repository once more; `tsc -b --force` takes 34 s).

**What changed:** process tests run the built worker and plugin host (`built-entries.ts` fails on a
stale build), their WebAssembly runs on the baseline compiler, and the new timing tests were made
cheaper (perf step 29 to 19 s; 18 s of it were this pass's own new tests at first).

**Tried and dropped:** ESLint with `parserOptions.project` instead of the project service (out of
memory at 3 GB); `disableSourceOfProjectReferenceRedirect` (no change); `--max-semi-space-size` for
ESLint (no change); Vitest's `threads` pool (3 s less wall time, the same CPU time); the ESLint cache
(unsafe with type-aware rules: a file's result depends on other files' types).

**Not reached:** the 2 minute budget on this machine. The floor with this CPU time is about
(290 to 340 s) / 3 + perf + typecheck, so 120 to 135 s. Further levers, each a decision of its own:
TypeScript's native compiler for ESLint once typescript-eslint supports it; a cached compilation of
jco's bindings generator (also a production gain); fewer separate isolation cores in the process
tests.

## Desktop

The desktop app (`desktop-v0.1.0`, Electron 46.0.0-beta.7, core in a utility process, IPC
transport; docs/architecture/desktop.md) measured on 2026-12-23 with
`xvfb-run -a node tooling/startup/measure-desktop.mjs 5`: the 3-core development machine, Linux,
X11 under Xvfb without a window manager, `--no-sandbox`, load average about 4 from other work.
Each run starts with a fresh data folder (first start: SQLite and state files created), two roots
(`big`: 10,000 empty files; `work`). Times from spawning Electron; medians of 5 runs.

| Measure                                                         | Repository build                       | Packaged (`linux-unpacked`)            |
| --------------------------------------------------------------- | -------------------------------------- | -------------------------------------- |
| First window                                                    | 778 ms                                 | 794 ms                                 |
| Roots list shown (core started, page connected over IPC)        | 1064 ms                                | 1062 ms                                |
| First rows of the 10,000-entry folder (opened via the path bar) | 1655 ms (1792, 1600, 1655, 1633, 1698) | 1664 ms (1656, 1664, 1670, 1616, 1735) |
| PSS of all processes, 3 s after the listing                     | 418 MB                                 | 422 MB                                 |
| RSS of all processes                                            | 742 MB                                 | 746 MB                                 |

PSS per process (repository build, last run): main process 79 MB, core utility process
(`node.mojom.NodeService`) 102 MB, renderer 121 MB, GPU process 68 MB, network service 23 MB, two
zygotes 12 MB each. No plugin host or worker was running at the time of the reading (no viewer
opened, no job).

Compared with the Electron spike (ADR-0006, `spikes/electron/README.md`, same machine): its first
listing (core as a child, folder given in the start URL) had a median of 2082 ms and 383 MB PSS,
its browser variant (Node server plus a fresh Chrome 160) 2962 ms and 518 MB. This measurement
reaches the folder by typing its path into the path bar after the roots list shows (the desktop
app has no start URL), so its first-listing time includes that interaction; the core in a
utility process costs about the same memory as the spike's child process (102 MB against 97 MB).
The app's memory is dominated by Chromium's processes (renderer, GPU, network, zygotes, main:
about 315 of 418 MB); the core is about a quarter, so a comparison with another core runs in
server mode, as decided (decisions-log 2026-12-23).

Not measured: Windows, macOS, Wayland, a real window manager, the Chromium sandbox enabled, warm
starts (an existing data folder), and memory after plugin hosts started.

### Runtime bundles

What ships is one bundled file per process instead of a `node_modules` tree (ADR-0009 amendment,
docs/architecture.md "Runtime bundles"). Measured on 2026-12-23 on the owner's workstation (8 cores,
16 threads, 64 GB, Windows 11; Linux: Docker in WSL2 on the same machine), with other sessions'
work possibly running on it. "Before" is dev at `7f7c6fb6`. Each variant ran twice, alternating;
both medians are given.

| Files and sizes                                               | Before                                            | After         |
| ------------------------------------------------------------- | ------------------------------------------------- | ------------- |
| Desktop runtime (`resources/core`), Linux: files, links, size | 4,732, 237, 57 MB                                 | 298, 0, 29 MB |
| Unpacked desktop app, Linux: files, size                      | 4,803, 341 MB                                     | 369, 313 MB   |
| Desktop runtime staged on Windows: files, size                | did not finish (stopped at 573,789 files, 3.1 GB) | 299, 29.4 MB  |
| Unpacked desktop app, Windows: files, size on disk            | none (see above)                                  | 371, 398 MB   |
| Docker image, `/app`: files, links, disk use                  | 4,708, 231, 69 MB                                 | 296, 0, 31 MB |
| Docker image, compressed (containerd image store)             | 103.1 MB                                          | 97.6 MB       |

| Startup and memory                                       | Before          | After           |
| -------------------------------------------------------- | --------------- | --------------- |
| Core on Windows: spawn to `/health`                      | 469, 483 ms     | 199, 212 ms     |
| Core on Windows: spawn to the first 10,000-entry listing | 609, 619 ms     | 328, 337 ms     |
| Core on Linux: spawn to `/health`                        | 396, 314 ms     | 190, 239 ms     |
| Core on Linux: spawn to the first 10,000-entry listing   | 951, 869 ms     | 651, 924 ms     |
| Core on Linux: PSS after that listing                    | 156, 156 MiB    | 125, 126 MiB    |
| Packaged desktop app on Linux: first window              | 658, 536 ms     | 292, 296 ms     |
| Packaged desktop app on Linux: roots list shown          | 965, 806 ms     | 452, 457 ms     |
| Packaged desktop app on Linux: first 10,000-entry rows   | 1,863, 1,746 ms | 1,318, 1,336 ms |
| Packaged desktop app on Linux: PSS of all processes      | 464, 463 MB     | 440, 437 MB     |
| Desktop app on Windows (see below): first window         | 517, 555 ms     | 298, 299 ms     |
| Desktop app on Windows: roots list shown                 | 714, 749 ms     | 510, 498 ms     |
| Desktop app on Windows: first 10,000-entry rows          | 1,181, 1,212 ms | 972, 962 ms     |
| Desktop app on Windows: private memory of all processes  | 501, 504 MB     | 473, 451 MB     |

- Core: `pnpm bench:core --only cold-start --command "node <entry>"` (median of 5 after a warm-up),
  the entry being `apps/server/dist/main.js` before and the staged image's after.
- Desktop on Linux: `tooling/startup/measure-desktop.mjs 5` under Xvfb against `linux-unpacked` of
  both versions. Desktop on Windows: the same steps, 7 runs, memory from `Win32_Process`; "before"
  is the repository build in the development Electron, because the old tree could not be packaged
  there, so part of that difference may come from packaging rather than bundling.

On Linux the core's first listing varied more between the two rounds than between the variants, so
only its start and its memory show a clear gain there.

The Docker image therefore uses the same bundles: faster start, about a fifth less memory for the
core, less than half of fdash's own files on disk, and one staging for both products.

Not measured: macOS (its Release job failed with EMFILE over the old tree's files; whether about 300
files cure it only that job can show), the size of the Windows installer and of what it installs,
and jobs' throughput, whose code is the same.

## 4. Core benchmark baseline (Node core)

`pnpm bench:core` (docs/benchmarks.md) against the built Node server of dev at `f183156e`, run on
2026-12-23 14:00 to 14:10 UTC under `flock .test-tmp/heavy.lock` on the 3-core dev machine (Intel
i3-9100, 12 GiB RAM, Linux 6.12 TrueNAS, ZFS dataset, Node 26.15.0; load average 3.8 before, 3.7
after). Warm-up 1, then 5 repetitions (3 for the gigabyte scenarios and `many-jobs`); median and
p95. Result file: `docs/benchmarks/baseline-node-2026-12-23.json` (compare another core against it
with `pnpm bench:core --compare`). Memory is the PSS of every process of the core in MiB; core CPU
is the CPU time of the whole process tree per repetition. It measured the unbundled `tsc` output, not
the bundle that ships; the suite has measured the bundle since (docs/benchmarks.md), so a new
baseline replaces this one.

| Scenario                                 | Median (p95)                                | Throughput              | Core CPU | PSS idle / peak / after                          | Peak by role                                              |
| ---------------------------------------- | ------------------------------------------- | ----------------------- | -------- | ------------------------------------------------ | --------------------------------------------------------- |
| Cold start to `/health`                  | 600 ms (621)                                |                         |          | 137 after the first listing (RSS 156), 1 process | server                                                    |
| Cold start to first 10,000 listing       | 834 ms (842)                                |                         |          |                                                  |                                                           |
| SIGTERM to exit                          | 46 ms (53)                                  |                         |          |                                                  |                                                           |
| `list-small` (10,000 entries)            | 114 ms (162)                                | 1.7 MB JSON             | 230 ms   | 137 / 198 / 198                                  | server                                                    |
| `list-large` (100,000 entries)           | 1,252 ms (1,363)                            | 17.3 MB JSON            | 2,420 ms | 309 / 555 / 458                                  | server                                                    |
| `list-large-first-page` (`limit=1000`)   | 1,342 ms (1,396)                            | 17.3 MB (no paging)     | 2,570 ms | 514 / 561 / 423                                  | server                                                    |
| `list-large-paged` (`limit=5000`)        | 1,731 ms (1,900)                            | 1 page                  | 2,620 ms | 477 / 517 / 457                                  | server                                                    |
| `list-large-filter` (11 matches)         | 881 ms (962)                                | 2 KB                    | 2,080 ms | 461 / 481 / 447                                  | server                                                    |
| `list-large-sorted`                      | unsupported: no server-side sort in the API |                         |          |                                                  |                                                           |
| `copy-small-files` (10,000 x 1 KiB)      | 37.5 s (38.7)                               | 266 files/s             | 45.2 s   | 182 / 270 / 183                                  | server 184, worker 93                                     |
| `copy-big-file` (2 GiB)                  | 3.1 s (6.9)                                 | 657 MiB/s               | 3.3 s    | 183 / 298 / 178                                  | server 183, worker 120                                    |
| `move-within-root` (10,000 files)        | 317 ms (322)                                | 31,600 files/s          | 390 ms   | 178 / 221 / 178                                  | server 178, worker 49                                     |
| `move-across-roots` (same disk)          | 322 ms (364)                                | 31,100 files/s          | 390 ms   | 178 / 226 / 178                                  | server 178, worker 55                                     |
| `delete-small-files` (10,000)            | 11.2 s (11.3)                               | 891 files/s             | 11.5 s   | 178 / 282 / 178                                  | server 178, worker 110                                    |
| `checksum-big-file` (1 GiB, plugin task) | 11.5 s (11.5)                               | 89 MiB/s                | 14.6 s   | 225 / 399 / 212                                  | server 174, worker 112, plugin sandbox 72, plugin host 51 |
| `download-big-file` (1 GiB)              | 1,069 ms (1,123), first byte 6 ms           | 958 MiB/s               | 1,370 ms | 235 / 241 / 240                                  | server 202, plugin host 39                                |
| `upload-put` (512 MiB)                   | 628 ms (692)                                | 815 MiB/s               | 1,050 ms | 241 / 243 / 243                                  | server 204, plugin host 39                                |
| `upload-job` (512 MiB)                   | 668 ms (699)                                | 767 MiB/s               | 1,090 ms | 243 / 244 / 243                                  | server 204, plugin host 39                                |
| `many-jobs` (200 copy jobs of 1 KiB)     | 37.2 s (37.3), submitted in 0.87 s          | 5.4 jobs/s, 32 events/s | 81.6 s   | 240 / 346 / 239                                  | server 216, 2 workers 101, plugin host 39                 |

What the numbers say (observations; nothing was changed in this pass):

- **Small files are CPU-bound in the worker.** Copying 10,000 files of 1 KiB costs 45 s of CPU
  (about 4.5 ms per file, almost all in the worker) for 37.5 s of wall time; deleting them 1.1 ms of
  CPU per file. A 2 GiB file copies at 650 to 770 MiB/s, so the cost is per file, not per byte.
  This is the first place a native worker (ADR-0021 step 1) or a profile of the Node worker would
  pay off.
- **One worker process per job costs about 0.4 s of CPU per job.** 200 one-file copy jobs take
  37 s at 5.4 jobs/s with 2 workers at a time (`maxConcurrentPerRoot` 2), 81.6 s of CPU in all; the
  server itself used 5.4 s of it.
- **SHA-256 runs at 89 MiB/s** because the checksum plugin hashes in plain JavaScript in its
  sandbox (11 s of sandbox CPU per GiB); the byte transport to the sandbox is not the limit
  (downloads move 958 MiB/s).
- **Listings are whole and uncompressed.** 100,000 entries are 17.3 MB of JSON per request; the
  local provider ignores `limit`, so the first page costs as much as the whole folder. The server's
  PSS grows to 555 MiB during these listings and stays at about 450 MiB afterwards (the V8 heap is
  not returned at once).
- **Moves on one filesystem are renames**: both roots live on one dataset, so even the move across
  roots took 0.32 s for 10,000 files. A move to another disk would copy and delete.
- **Memory per process**: the server idles at about 137 MiB PSS on a fresh start with one 10,000
  listing done and at 180 to 240 MiB after the heavier scenarios; a job worker peaks at 49 to
  120 MiB, a plugin host at 39 to 51 MiB, a plugin sandbox at 72 MiB.
- Noise: `copy-big-file` ranges from 2.7 to 6.9 s (ZFS write-back of the previous 2 GiB); the
  job scenarios stay within about 4 percent, the listings vary more (`list-small`
  105 to 162 ms).

In the baseline file, a role named `unknown` (51 MiB and 2.9 s of CPU, during `many-jobs`) is workers
caught while starting or ending; the suite now names such processes `starting-or-exiting`. Until
2026-12-24 it could also name a worker `node` for its whole life, when a sample met it between fork
and exec; no scenario of this file has that role, so its other figures by role stand.
