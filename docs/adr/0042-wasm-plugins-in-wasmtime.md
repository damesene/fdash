# ADR-0042: WebAssembly plugins run in wasmtime inside the Rust executable

- **Status:** Accepted (owner 2026-12-24). The key of the cache check lives in the server's memory, on condition that the
  timing shows a short compile (decision 5); it does ("Measurement")
- **Date:** 2026-12-24

## Context

fdash ships with the Rust core (owner decision 2026-12-24). Before the first release WebAssembly plugins are to run in
wasmtime inside its executable, and our own plugins are to be rewritten in Rust. JavaScript plugins stay in Node for
good; viewer pages stay HTML and JavaScript. Today a component runs in Node through jco (ADR-0037).

The trial (`spikes/wasmtime` in the git history) ran the test component and Rust versions of `checksum` and `renditions` in wasmtime
behind the unchanged core, on Windows and Linux. **Nothing was timed** in the trial; the measurement came later (below).

## Decision

1. **The world stays as it is, but its functions become `async func`** (owner 2026-12-24; "Asynchronous calls" below).
   The WIT has them since the same day, under the same package version `0.5.0` (ADR-0023, amendment). Requests are converted between JSON and component
   values by the component's own types and the generated method tables; no further generated code is needed. Only the
   interface `bytes` is bound statically, because as dynamic values every byte would be a value of its own.
2. **One process per plugin stays**, as another mode of the server's executable, like the job worker. The link, the
   JSON-RPC, the handshake, timeouts, backoff, recycling and kills do not change. `.wasm` entries start that mode,
   `.js` entries start Node.
3. **One thread runs the plugin's calls side by side.** A call that waits for the core lets the others go on, as in a
   JavaScript plugin. The thread runs wasmtime's event loop (`Store::run_concurrent`); every call of the core enters it
   as a call of its own, never from inside a host function, which would trap. A second thread reads the link.
4. **Limits.** wasmtime's store limiter caps the plugin's memory: growing beyond it is a trap. It needs a setting of its
   own (`plugins.maxWasmMegabytes`, 512, owner 2026-12-24): the 256 MB of `maxHeapMegabytes` are too few for the renditions
   plugin. Its first version needed up to 329 MB for pictures of 24 megapixels, the present one up to 289 MB ("Memory of
   large photos" below); a progressive CMYK file near the size limit would need about 420 MB (calculated, not measured).
   The core's call timeout and kill stay the limit for time. Epoch interruption worked with synchronous calls and is left
   out until something needs it: with calls side by side its deadline is that of all of them. Fuel is not needed. A trap ends the process with a message, a crash to the core as today.
5. **The compiled form is kept on disk**, because an executable without the compiler could not run a plugin a user
   installs. Loading it is `unsafe`: wasmtime does not check it, so whoever can write it runs native code as fdash.
   Therefore:
   - The compiler runs in a short process of its own, which runs no plugin code. The server receives the result and is
     the only writer (principle 5): `<config>/cache/plugins/<name>.cwasm`.
   - The name is the SHA-256 of the component's digest and `Engine::precompile_compatibility_hash()`, which covers
     wasmtime's version and settings. Another package or another fdash therefore never finds an old file.
   - The file begins with an HMAC-SHA256 over that name and the bytes. The plugin process gets the key over its link,
     checks, and loads the very bytes it checked, never the file again.
     The server's own key never leaves it: each file has a key of its own, derived from it and the name.
   - Whatever does not match is not loaded: it is compiled again and replaced, with a warning.
   - **The key is random, made at each start of the server, and lives only in its memory** (owner 2026-12-24, on
     condition that the measurement shows a short compile). Files from before a restart can no longer be checked, so the
     server removes them when it starts, without a warning. The files then serve one run of the server: a plugin process
     that starts again, after idling, recycling or a crash, does not wait for the compiler.
   - **The server compiles the enabled Wasm plugins in the background after its start**, so that nobody waits for it: one
     after another in the compile process, at low priority, never before the server answers and never in the way of the
     first listing. A plugin that is needed earlier is compiled beside it, at most two at a time; one whose own compile runs already
     waits for that, at its low priority, because Linux lets no process raise a priority again. A failed compile is logged and affects that plugin only.
   - Fallback if compiling takes too long: a key on disk that only the server's user can read. Compiled files then
     outlive a restart, with the weakness described below.
6. **The current wasmtime release (52.0.1), and wasmtime 60 when it comes out** (owner 2026-12-24; "Which release"
   below). The version stands in one place, `rust/Cargo.toml`. A new one compiles the plugins again by itself,
   because the compatibility hash is part of the cache's name.
7. **jco goes** together with `apps/plugin-host/src/wasm`, once no core runs components in Node (done on 2026-12-25).
   Until then it ran the asynchronous components as they are, so the WIT did not have to wait for the wasmtime host.

### Asynchronous calls

With synchronous calls a component did one thing at a time, and a provider hung until the core's timeout killed it.
Two cases were proved with today's Node core and a real plugin process, where the same provider in JavaScript passes:

- **A read larger than the link's buffers (8 MiB).** The core takes the stream only after the answer to `vfs.read`; the
  component cannot write on after it has answered.
- **An archive inside an archive.** `vfs.open` of the inner one waits for `source.read`, for which the core calls
  `vfs.read` of the outer one, in the same busy instance.

A listing also waits for a slow reader. With `async func` the plugin answers with the stream and writes on in a task of
its own, and calls overlap wherever they wait. All three cases pass in wasmtime (`tests/archive-zip-calls.test.ts`) and
the two that hung also in Node through jco (`tests/concurrent-calls.test.ts`).

**Nothing changed for JavaScript plugins, their SDK and the plugin host**: the generated types already answered with
promises, and the JSON-RPC stays. Plugins in Rust are written with `async fn`, and must expect other calls wherever they
wait (ADR-0023, amendment). Rejected (owner 2026-12-24): synchronous calls with reads in steps, because they
put more work into every plugin and the core and do not cure nested archives without a second instance.

### Which release

- **48 leaves a doubt.** Async is on by default there (since 46) and its security bugs were fixed in it, but releases 50
  and 51 brought async in line with the specification with many fixes that are not security bugs. wasmtime ports such
  fixes back "on a volunteer basis"; the notes of 48.0.1 to 48.0.12 show none of these (read, not compared in code).
- **In 52 it is complete for us.** The proposal's table lists async with tests, as finished and fuzzed; only the C API
  has gaps. What is unfinished (`more async options`, `stackful async`) is not used by our plugins. The security policy
  covers the component model (tier 1) without naming async; advisories about async were published and fixed like others.
- **Plugins built now keep loading.** The component model keeps the features of a WASI release stable, and async is part
  of WASI 0.3.0 (2026-06-11). Tried: components made with `wit-bindgen` 0.57.1 and 0.64.1 pass in 48.0.12 and in 52.0.1.
  One made with 0.49.0, from before WASI 0.3.0, traps in both.
- **Guest tooling:** `wit-bindgen` 0.64.1 with the feature `async-spawn`. It is below 1.0 and its Rust interface moves
  (`spawn` became `spawn_local`), so `fdash-plugin-sdk` hides it from plugin authors.
- **Until wasmtime 60.** A release comes on the 20th of each month and gets security fixes for two months; every twelfth
  gets them for 24. 52.0.0 is from 2026-12-21, so its fixes end around 2027-02-20. 60 is due on 2027-08-20 (by the
  schedule, not announced). Until then fdash must move to a newer major release **at least every two months**, four times
  up to 60, and release a patch when an advisory concerns it. The 48 line had twelve patch releases in its first four months.
- **How we hear of it.** RustSec carries wasmtime's advisories, so `cargo deny check` in CI fails on a known one once
  wasmtime is in `rust/Cargo.toml`. That job runs only on pushes, and an advisory appears without one,
  so `.github/workflows/advisories.yml` is proposed: every day `cargo deny check advisories`, and a check that fails when
  the release in use no longer gets security fixes (`tooling/release/src/wasmtime-support.ts`), of which `cargo deny`
  knows nothing. GitHub starts a schedule only from the default branch, so it does nothing before it is on `main`.

### Our plugins in Rust

- **Sources** lie where the plugin lies, `plugins/<id>/`, in a Cargo workspace of their own, `plugins/Cargo.toml`: other
  target, other profile, no crate of the core.
- **`packages/fdash-plugin-sdk`**, a crate under Apache-2.0 like the SDK in TypeScript, is what a plugin is written with:
  the bindings of the WIT (so no plugin names `wit-bindgen`), errors, incoming and outgoing streams that are cancelled or
  fail when they are dropped too early, pages of a listing, the files and outputs of an operation, and work that goes on
  after the answer.
- **Built, not committed.** One command builds every plugin or the named ones (`tooling/rust-plugins/build-plugins.mjs`). It needs
  Rust, and `plugins/rust-toolchain.toml` pins its version and names the WebAssembly target, so rustup adds both. `wasm-tools` is not needed: a program of
  25 lines with the crate `wit-component` makes the component. A component is made again only when its sources, the WIT, the
  build, the compilers or the settings have changed, as `pnpm check:rust` does.
- **clang** is needed by `renditions` alone; the others build without it, and its own build then says what to install. Or
  `--fetch-clang` fetches the one of wasi-sdk 35 into `node_modules/.cache`, checked against a SHA-256 in the source before
  it is unpacked. Only the compiler and the archiver are kept: 75 MB on Windows, 146 MB on Linux. But the download is 674 MB
  there and 195 MB on Linux, so it happens only when asked for.

All three plugins are done as trials with asynchronous calls. The tests of their JavaScript twins run unchanged against
both forms, with the few exceptions named here, and further tests compare both on damaged input and side by side calls.

**`checksum`.** One file after another, one piece of at most 1 MiB at a time. It reads nothing ahead itself: the link
already does, up to its buffer. Two files of 300 MiB hashed at once fit into 4 MiB of the component's memory (3 MiB are
too few). Left out are only the tests of the JavaScript class `Sha256`; its vectors and lengths are checked of both
plugins through the task instead.

**`renditions`.** The same three test files pass, with the file and the codec given by the test. 20,000 damaged headers
are read the same; the JavaScript takes bytes after the end of a cut file as zeros, the Rust form refuses such a file. Of
400 damaged pictures none ends the process, and 54 end differently, drawn by one form and refused by the other: other
decoders give up at other places. fdash asks a plugin for one rendition at a time (`RenditionRenderer`), so the memory
below stays that of one picture, although the plugin could now draw several.

**`archive-zip`.** Its container format is our own code, a translation of the
one in TypeScript without a call to the host; `flate2` (with `miniz_oxide`, all Rust) compresses and `crc32fast` sums. No
crate for zip archives fits: a plugin reads by awaiting ranges, and lists names that are not valid text.

- The tests of the plugin in JavaScript run unchanged against both forms, 86 of 88. The other two concern only
  JavaScript (a runtime without Compression Streams, overlapping calls of a writer) and moved into files of their own.
- 400 damaged archives, the same in each run, give the same listings, bytes, files and messages in both, with one difference: data that is both
  damaged and too long is refused for the one or the other reason.
- A file of 32 MiB, an archive in an archive and a listing beside a waiting reader work in wasmtime. The unchanged Rust
  core does the first two with it as well, and packs and unpacks through jobs (tried on Windows).
- Packing, reading and unpacking a file of 600 MiB fits into 4 MiB of the component's memory. Only the list of
  entries grows with the archive, as in JavaScript.
- That list has a limit, which JavaScript has not: a name of 65,535 bytes can stand for 32,768 folders, so an archive of 1 MB
  could fill the memory of the plugin, end it and with it every open archive. The entries of all open archives may take
  352 MiB together, counted as 200 bytes a file and 400 a folder with their names; beyond it an archive is refused
  (`invalidInput`, "too many entries"). Measured on 2026-12-25 as the least memory with which the plugin opens an archive:
  154 MB for a million files in 1,000 folders (81 MB of names and records), 266 MB for 1.77 million short names in one
  folder (156 bytes each), 274 MB for 0.92 million folders in each other (312 each), and 341 MB for the most costly one
  found, 0.6 million folders with one file each. All within the 512 MB a plugin gets; with a smaller
  `plugins.maxWasmMegabytes` such an archive can still end the plugin.
- Names with a NUL, with more than 1,000 folders or a part over 4,096 bytes (the longest name fdash takes) are left out and
  counted like those with `..`, in both forms. Before, a NUL made the whole folder unreadable. A compression method that
  cannot be read is refused before anything is unpacked, in both forms.
- Known and left as they are: entries whose data overlaps are each read as they stand, so a small archive can unpack into
  far more bytes than it has. Names equal but for case are two files; on a disk that does not tell them apart the
  second meets the first, and "overwrite" replaces it. A file that vanishes, or grows past the 4 GiB its header has room
  for, while it is packed fails the job.
- The component has 0.46 MB. `zlib-rs` instead of `miniz_oxide` made five files of 14.7 MB together 3 % larger, not smaller.
- It behaves differently in four rare cases. The interface has no clock, so a packed item without a time gets 1980-01-01,
  not the present. A name over 65,535 bytes fails instead of making a broken archive. An output the conflict policy skips
  ends `pack` at once. Cancelling is noticed at the next call to the core.

### What cannot be made safe

The check protects against whoever can write the cache but not read the key. With the key in the server's memory, access
to the configuration folder is not enough to forge a compiled file. With the fallback, a key on disk, it is: someone who
can read and write that folder as fdash's user can already install a plugin, but that runs under Node's permission model
or in the Wasm sandbox, while a forged compiled file is native code. Neither protects against someone who can read the
memory of the server's process.

The sandbox changes as well. Today a hole in the Wasm runtime still meets Node's permission model. The wasmtime
process is native and has the rights of the server's user, so an escape from wasmtime reaches what fdash reaches. On
Linux the process could give up file and network access before it loads the plugin (Landlock, seccomp); this was not tried.

## As built

The host, the compiler and the cache are in the Rust core (docs/architecture/wasm-plugins.md, "In the Rust core").
Besides the decisions above:

- `checksum` ships in Rust since 2026-12-25 (`plugins/checksum`, 0.22 MB).
- `renditions` ships in Rust since the same day (`plugins/renditions` 1.2.0, 1.27 MB). It needs no worker threads, so the
  exception for `--allow-worker` (ADR-0034) went with its JavaScript form, and it holds no LGPL component.
- `archive-zip` ships in Rust since the same day (`plugins/archive-zip` 1.5.0, 0.46 MB), so no built-in plugin runs in Node any
  more. The JavaScript forms of the three and jco were removed the same day. Node stays for plugins in JavaScript.
- The executable as shipped grew from 17.3 to 30.6 MB on Windows (17,336,320 to 30,594,560 bytes) and has 28.0 MB on Linux
  (27,951,744 bytes). `tooling/release` refuses one above 33 MB. The whole staged runtime with the Windows executable has
  58.8 MB, of 62 MB allowed.
- Compiling is limited to five minutes, 256 MiB of output and 1 GiB of memory (`RLIMIT_DATA` on Linux, a job object on
  Windows; `renditions`, our largest plugin, needs 98 MB). At most two plugins are compiled at a time.
- A failed compile is the plugin's fault when the component is missing, refused, too large or not finished in the time
  somebody waited for it. It counts as
  a failure of the plugin and is not tried again until the component changes or the server restarts. A compiler that
  does not start or crashes, a file that cannot be read or written and a background compile that takes too long are the
  machine's fault: `IO_ERROR` with the reason
  `unavailable`, which never disables a plugin, and no new try within a minute. A compiler that reaches its memory limit
  crashes, so it counts as the machine's fault too: the core cannot tell the two apart. Running without the file was
  not chosen: a disk without room for it has none for the state of fdash either.
- The server reads a compiled file again, in pieces, only when its size or time changed. Who changes it and hides that
  is found out by the plugin's process, which checks what it loads. That plugin then fails until the server restarts.
- **What a plugin passes to the core is bounded besides its memory**, because wasmtime copies the parameters of a call
  before fdash sees them: 64 MB in all calls that wait, 10,000 calls that wait, 1,024 open outgoing streams, and 256 MB of
  values in one call or answer. As wasmtime counts them, a plan of 50,000 moves between deep folders, 58 MB of JSON, needs
  between 128 and 160 MB; the link to the core refuses that one, and takes it between folders six deep (ADR-0040, 19). A hostile component in a process with a limit of 64 MB stayed below 320 MB; without these bounds it took
  1.4 GB before the measurement ended. What the core sends to a plugin that is busy waits in the plugin's process.
  Above 256 MiB of it the process reads nothing more, and ends when nothing is taken for 10 s; what waits in the core then
  has the same limit there, as for a plugin in Node.
- Two servers with one configuration folder are not supported, as for all state of fdash. They would remove and
  replace each other's files, but neither loads a file of the other.
- The background compile starts two seconds after the server, at a lower priority of the system.
- A job is not started before its plugins are compiled; when one does not compile, the job fails.

## Alternatives considered

- **Leave Wasm plugins in Node (jco).** No work and a second fence, but Node for our own plugins too, and jco's
  generator at every start (ADR-0037: 0.4 to 0.5 s and about 110 MB per process on the development machine).
- **Many plugins in one process** on wasmtime's async support. Principle 3 and ADR-0003 exclude it.
- **Only the runtime, without the compiler.** Saves about 10 MB, but every package would need a compiled form per
  platform and wasmtime version, and installing it would mean trusting native code.
- **Native Rust plugins inside the core.** Fastest and smallest, but our plugins would no longer use the public API, and
  a decoder of untrusted pictures would run without a sandbox.
- **wasmtime 48, with 24 months of fixes.** No updates every two months, but see "Which release".

## Consequences

- The executable grows from 17.4 to 29.4 MB on Windows and from 15.9 to 27.0 MB on Linux: 1.2 MB runtime, 10.8 and 9.8 MB compiler. jco's 6.8 MB leave the
  package, and `renditions` shrinks from 8.3 to 1.2 MB. There are 60 more crates (from 169 packages to 229 besides the
  trial's own); all their licences are already allowed in `rust/deny.toml`.
- A component's memory never shrinks. The host can drop an instance after a large picture and make another from the
  compiled component; recycling the process stays as the fallback.
- **Rewriting our plugins.**

  | Plugin         | Server code that could become Rust | Page that stays | Worth it                                                         |
  | -------------- | ---------------------------------- | --------------- | ---------------------------------------------------------------- |
  | `checksum`     | all of it                          | none            | Yes: small, done in the trial                                    |
  | `renditions`   | all of it                          | none            | Yes: replaces libvips, its threads and 6.7 MB; done in the trial |
  | `archive-zip`  | all of it, about 2,000 lines       | none            | Yes: the largest, done as a trial with asynchronous calls        |
  | `image-viewer` | none                               | all             | No                                                               |
  | `pdf-viewer`   | none                               | all (pdf.js)    | No                                                               |
  | `text-viewer`  | none                               | all             | No                                                               |
  | `file-types`   | none, a manifest only              | none            | No                                                               |

- **Pictures.** `zune-jpeg`, `png`, `image-webp` and `fast_image_resize` build for Wasm. No format is lost: JPEG
  (progressive, grey, all orientations), PNG (palette, 1 and 16 bit, alpha, interlaced) and WebP (lossy, lossless,
  alpha, the first picture of an animation) all came out. **One thing gets worse:** CMYK photos are
  converted plainly, without their colour profile: the hues are right, but the colours are more saturated than in print.
  That stays for 0.9 (2026-12-25); a conversion with the profile, for example with `moxcms` (not tried), is a later option.
  One without Adobe's marker is refused, because its inks would be read inverted and give a negative.
- **Pictures made to do harm.** Running out of memory traps, so it is a crash of the plugin for the core, and the third in
  ten minutes switches off all thumbnails. So every decoder must find the size that the header said and that was checked
  (`FF 00` before a marker made our reader and `zune-jpeg` see two different pictures), and an edge over 65,535 is refused.
- **Kept from the JavaScript form:** the EXIF orientation of PNG and WebP counts too. **Better than it:** the size of the
  original is then the upright one, a cut interlaced PNG is drawn coarsely instead of being refused.
- **The WebP encoder: Google's libwebp 1.6.0 (owner 2026-12-24).** It is C, compiled into the component
  through the crate `libwebp-sys`. Where nothing had to be resized its files have the size and the dB of today's (one PNG
  with alpha came out 2 % larger); where something had, the resizer makes the difference, not the encoder. The component is 1.22 MB, against 1.56 MB with `zenwebp`; the SIMD
  code is 0.19 MB of it and gives the same files. It decodes WebP too, at a reduced size, which saves the most memory.
  - Licences: libwebp BSD-3-Clause with a patent grant. The crate declares MIT but ships no licence text, neither in
    the package nor in its repository. The owner accepts the declaration: our notices name the crate and its authors with
    the standard MIT text and say that the package ships none (`plugins/renditions/THIRD-PARTY-NOTICES.md`).
    Nothing is vendored. `libwebp-sys2` (BSD-3-Clause, with its text, libwebp 1.5.0) stays the way out.
    The two headers that turn SSE2 into WebAssembly SIMD are Emscripten's (MIT or NCSA).
  - Building needs `clang` with the WebAssembly target and `llvm-ar`, no C library and no WASI: six small headers and 80 lines
    of Rust stand in. It built with clang 23 on Windows and 19 on Linux (Debian); the C part also with Ubuntu 24.04's
    clang 18. GitHub's Ubuntu and Windows images list clang. One component serves every platform, so one job can
    build it; made on Windows and on Linux it is not the same byte for byte.
  - The others: `zenwebp` is as good, but AGPL-3.0-only or commercial, which would bind the plugin to version 3;
    `image-webp` (MIT or Apache-2.0) makes files between 10 % smaller and 30 % larger (mostly larger) and is 1 to 8 dB
    further from the original.
- **Memory of large photos.** The plugin's memory in MiB for 24 megapixels, longer edge 128 / 512 / 2048:

  | Picture                 | First version   | Now             | What is left                                       |
  | ----------------------- | --------------- | --------------- | -------------------------------------------------- |
  | JPEG, baseline          | 19 / 30 / 168   | 19 / 30 / 60    | the file, the reduced picture                      |
  | JPEG, progressive 4:2:0 | 89 / 99 / 214   | 88 / 99 / 214   | the coefficients of the whole picture (72 MB)      |
  | JPEG, progressive 4:4:4 | 164 / 175 / 289 | 164 / 175 / 289 | the same (144 MB)                                  |
  | WebP, lossy             | 329 / 329 / 329 | 12 / 14 / 86    | the file, the reduced picture                      |
  | WebP, lossy with alpha  | 260 / 260 / 260 | 81 / 84 / 145   | the alpha plane and the file                       |
  | WebP, lossless (46 MB)  | 299 / 299 / 299 | 139 / 142 / 182 | the whole picture, which the format refers back to |
  | PNG (65 MB)             | 317 / 317 / 317 | 69 / 75 / 109   | the file, rows already narrow                      |
  | PNG, interlaced (66 MB) | 318 / 318 / 318 | 138 / 144 / 168 | the whole picture                                  |

  It went into the whole file (up to 64 MB), the whole picture (72 or 96 MB), a second copy of it as RGBA in a buffer
  that grew by doubling, and a third multiplied by alpha for the resizer. Now libwebp decodes at a reduced size, PNG and
  large JPEG renditions are made narrow row by row, opaque pictures get no alpha copy and the file is dropped once it is
  decoded: about 140 lines more in the plugin, besides 200 for libwebp. Progressive JPEG has no such way. The EXIF thumbnail was already used
  where it is large enough. Reading the file in pieces would save up to 64 MB more and is not worth its code yet.
- **Still open: a plan that is too large for a message looks like a broken plugin.** The web app shows only "A plugin
  failed", because it never shows the core's text, and the refusal counts as a failure of the plugin, so a few in a short
  time disable it. A reason of its own would change five places for a rare case (2026-12-25).
- wasmtime has SIMD for components and no threads. The resizer and libwebp use SIMD, `zune-jpeg` has none for Wasm.

## Measurement

Done on 2026-12-25 with three forms of the same plugins: JavaScript in Node, Wasm in Node (jco) and Wasm in wasmtime
([results, tables and limits](../benchmarks/plugins-2026-12-25.md)).

- The three plugins at rest take 8.57 MiB instead of 133 on Windows, 17.6 instead of 169 on Linux. Hashing, thumbnails and
  unpacking are faster than in JavaScript.
- Packing a ZIP archive is slower (1.29x on Windows, 1.16x on Linux), and so is listing 50,000 entries again (1.26x and 1.10x). The causes were not looked for.
- **The condition of decision 5 holds**: the longest first call, compiling included, took 113 ms on Windows and 105 ms on Linux. The key stays in the
  server's memory.
