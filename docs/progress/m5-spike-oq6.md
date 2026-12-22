# M5 spike: plugin server code as JavaScript or WebAssembly (OQ-6)

Spike approved by the owner on 2026-12-20, run 2026-12-21 on branch
`worktree-agent-a3e25f9893bf8bdb7` from `m4-done`. Code: `spikes/oq6-plugins/` (see its README).
No production code was changed.

## Question

OQ-6 option B: plugins as plain JavaScript and as WebAssembly components behind one interface,
defined once, with the TypeScript SDK generated. The spike measures whether the Wasm side is
practical in the Node plugin sandbox (ADR-0013, ADR-0014), what a JavaScript plugin compiled to
Wasm costs, and how far "one definition, two outputs" gets.

## Setup

- Machine: Intel Core i3-9100 at 3.6 GHz (3 cores available to the container), 10 GB RAM, Linux
  6.12, Node v26.15.0, no SHA CPU extensions.
- Toolchains: Rust 1.100.1 via rustup (minimal profile, targets `wasm32-unknown-unknown` and
  `wasm32-wasip1`), `wit-bindgen` 0.49, `sha2` 0.10, `serde_json` 1; npm: `@bytecodealliance/jco`
  1.44.0, `@bytecodealliance/componentize-js` 0.25.1 (StarlingMonkey, and QuickJS through
  `componentize-qjs` 0.6), `esbuild` 0.28.2, `@noble/hashes` 2.5.1, `zod` 4.6.7.
- **Interface:** one WIT world (`wit/plugin.wit`): `ping(u32) -> u32`; streaming SHA-256
  (`hash-begin`, `hash-update(handle, list<u8>)`, `hash-finish -> string`); `image-info(list<u8>)
  -> option<image-info>` (PNG IHDR, JPEG SOF); `plan(list<entry>) -> list<operation>` (10 000
  entries, "move every file into a folder named after its extension", paths as segment lists);
  `plan-json(string) -> string` (the same plan as one JSON message in and out).
- **Variants**, all giving byte-identical answers (`bench/smoke.mjs`):

  | Variant     | What                                                                                                                          |
  | ----------- | ----------------------------------------------------------------------------------------------------------------------------- |
  | `transport` | No plugin work; the transport alone, as the baseline.                                                                         |
  | `js-native` | TypeScript, bundled by esbuild, hashing with `node:crypto` (what a real JS plugin does).                                      |
  | `js-pure`   | The same TypeScript hashing in pure JavaScript (`@noble/hashes`).                                                             |
  | `rust`      | Rust with `wit-bindgen`, `wasm32-unknown-unknown`, wrapped by `jco new` into a component, run through `jco transpile` output. |
  | `js-sm`     | The `js-pure` code compiled to a component by ComponentizeJS (StarlingMonkey).                                                |
  | `js-qjs`    | The same through the QuickJS backend (`componentize-qjs`).                                                                    |

- **Sandbox process** (`host/plugin-host.mjs`): `node --permission --allow-fs-read=<spike dir>`,
  JSON lines on stdin and stdout for calls, binary frames `[u32 id][u32 len][bytes]` on fd 3 for file
  content (the ADR-0014 framing). Every variant runs in it; only the loaded plugin differs.
- **Why `wasm32-unknown-unknown` + `jco new` + `jco transpile`:** Node 26 has no native component
  model; `jco transpile` turns a component into an ES module plus core Wasm that V8 runs with its
  normal JIT tiers, needs no `--allow-wasi`, and works under `--permission`. Built for
  `wasm32-unknown-unknown`, the component imports **nothing**: no WASI, no clocks, no filesystem.
  `wasm32-wasip2` would add WASI imports that need `@bytecodealliance/preview2-shim`, which is not
  a sandbox by itself. `node:wasi` (preview 1) is experimental and documented as not secure.
  Javy was not tried: `componentize-qjs` covers QuickJS with WIT support, which Javy lacks.
- Each figure: median [min..max]. Cold start and idle memory over 10 runs, everything else over 3
  runs of a fresh process. Raw data in `spikes/oq6-plugins/results/*.json`.

## Results

### Size of what is shipped

| Artifact                              | Raw        | gzip -9   |
| ------------------------------------- | ---------- | --------- |
| js-native bundle                      | 1.7 KiB    | 0.9 KiB   |
| js-pure bundle                        | 7.9 KiB    | 3.5 KiB   |
| rust component                        | 143.3 KiB  | 59.6 KiB  |
| rust transpiled (JS glue + core Wasm) | 203.5 KiB  | 72.5 KiB  |
| js-sm component (StarlingMonkey)      | 11 137 KiB | 3 794 KiB |
| js-qjs component (QuickJS)            | 1 546 KiB  | 594 KiB   |

The Rust component includes `serde_json` (about 77 KiB raw); without it, it was 66 KiB.

### Start, memory, calls, streaming

| Variant   | Cold start to first reply (ms) | Plugin load (ms)  | Idle RSS (MiB)    | Peak RSS (MiB) |
| --------- | ------------------------------ | ----------------- | ----------------- | -------------- |
| transport | 62.8 [36.8..77.3]              | 0.07              | 40.4 [40.1..40.7] | 132 [130..135] |
| js-native | 73.4 [56.5..78.1]              | 3.62 [3.47..3.97] | 42.3 [42.0..42.5] | 146 [145..148] |
| js-pure   | 68.4 [42.3..88.2]              | 1.53 [1.46..1.87] | 41.0 [40.6..41.2] | 146 [145..159] |
| rust      | 77.9 [51.5..87.4]              | 4.44 [4.34..5.80] | 42.6 [42.3..42.7] | 179 [174..180] |
| js-sm     | 113 [81.8..135]                | 35.9 [34.7..47.2] | 62.2 [62.1..62.6] | 256 [255..260] |
| js-qjs    | 87.8 [61.0..104]               | 18.9 [15.4..22.2] | 51.5 [51.2..51.8] | 193 [166..200] |

Peak RSS is `VmHWM` after the whole run (1 GiB stream for the first four, 64 MiB for js-sm and
js-qjs, plus the plans). Most of it is the transport's read buffers (the `transport` row).

| Variant   | 10k calls in process (ms) | 10k IPC round trips (ms) | plan typed, in plugin / end to end (ms) | plan JSON, in plugin / end to end (ms) | SHA-256 stream          |
| --------- | ------------------------- | ------------------------ | --------------------------------------- | -------------------------------------- | ----------------------- |
| transport | 0.29                      | 341 [336..382]           | 0.01 / 11.1                             | 0.01 / 6.2                             | 1040 MiB/s (0.98 s/GiB) |
| js-native | 0.31                      | 337 [332..340]           | 2.2 / 24.9                              | 6.7 / 27.9                             | 325 MiB/s (3.15 s/GiB)  |
| js-pure   | 0.86                      | 347 [321..359]           | 3.6 / 24.7                              | 6.7 / 28.2                             | 130 MiB/s (7.85 s/GiB)  |
| rust      | 1.01 [0.96..1.05]         | 338 [323..338]           | 26.0 / 53.1                             | 8.1 / 27.5                             | 195 MiB/s (5.25 s/GiB)  |
| js-sm     | 125 [120..127]            | 493 [487..500]           | 320 / 345                               | 199 / 220                              | 1.07 MiB/s (955 s/GiB)  |
| js-qjs    | 50.6 [48.8..53.1]         | 401 [399..403]           | 61 / 84.7                               | 61 / 82.8                              | 1.24 MiB/s (823 s/GiB)  |

Spread of the streaming figures was within 3 % for every variant.

Reading the numbers:

- **Per-call overhead into Wasm is negligible** next to the process link: 0.1 µs per call into the
  Rust component versus 34 µs per IPC round trip. The plugin's runtime does not matter for short
  calls; the transport does.
- **Rust in Wasm is in the same class as JavaScript:** hashing at 60 % of native `node:crypto` and
  1.5 times pure JavaScript. Start is 5 ms slower, idle memory the same.
- **Rich typed records through `jco` are slow:** 10 000 entries in and 9 810 operations out cost 26 ms
  in the generated canonical-ABI glue (strings encoded one by one, `u64` as `bigint`), against 8 ms
  for one JSON string in and out with `serde_json` inside. A message-based interface (JSON text plus
  byte chunks) is both simpler and faster than fine-grained WIT records in a JavaScript host.
- **JavaScript compiled to Wasm is not usable for byte work:** about 1 MiB/s of SHA-256 (an
  interpreter inside Wasm, no JIT), about 100 times slower than the same code run by V8, 1.5 to
  11 MB per plugin, and 10 to 20 MB more memory. It only makes sense for a host without a
  JavaScript engine, which fdash is not.

### Sandbox

`bench/sandbox.mjs`, JavaScript code in the sandbox process (which is what a JavaScript plugin is):

| Probe                                      | `--permission` | No flag |
| ------------------------------------------ | -------------- | ------- |
| read `/etc/hostname`                       | denied         | allowed |
| read files in its own directory            | allowed        | allowed |
| write into its own directory               | denied         | allowed |
| spawn a process                            | denied         | allowed |
| HTTP to a listening local port             | denied         | allowed |
| read environment variables (`HOME`)        | **allowed**    | allowed |
| signal 0 to the parent pid                 | **allowed**    | allowed |
| write forged replies to stdout (transport) | **allowed**    | allowed |
| replace host globals (`JSON.parse`)        | **allowed**    | allowed |

- A **Wasm component** sees none of this. Each of the three components imports only the
  type-only interface `fdash:spike/types` (`jco wit`); no functions at all. It can reach the host
  only through imports the host chooses to give it, so capabilities are explicit per plugin and per
  call, and it cannot touch the transport, the environment or other code in the process.
- **JavaScript plugins** rely on the Node permission model, which works (no files outside, no
  writes, no network, no processes in Node 26) but leaves environment variables readable, signals
  possible and the host's own objects (transport, globals) reachable. Mitigations: start the sandbox
  with an empty environment, keep it one plugin per process, and treat every message from it as
  untrusted (already the rule: contracts are validated on both sides).
- **Killing:** a busy loop inside a plugin call is stopped only by killing the process, the same for
  every variant (SIGKILL to exit 2.3 to 2.7 ms). Wasm adds no in-process interruption under `jco`.
- **Traps:** an exception inside a JavaScript-in-Wasm export or a Rust panic (`panic = "abort"`)
  becomes `wasm trap: unreachable` with no message, and every later call fails with `cannot enter
  component instance`. The host must treat a trap as "restart the instance", and WIT functions
  should return `result<_, error>` so expected failures carry a message.
- **Memory limit:** Wasm linear memory can be capped by the module's maximum, but `jco transpile`
  exposes no host-side cap; the process-level limit (cgroup or `--max-old-space-size` plus RSS
  watch) is what applies to all variants.

## One definition, two outputs

The owner expects one interface definition from which the TypeScript SDK side is generated, not two
hand-written ones. Both directions were tried with the spike interface.

**zod as the source, WIT generated (prototype, works).** `schema/plugin-api.ts` defines the types
and a function table (like `FRAME_RPC`) in zod. `schema/generate-wit.ts` (90 lines, own generator)
goes through `z.toJSONSchema` (which fdash contracts must already support losslessly) and writes
`schema/generated/plugin.wit`. Result: `jco types` produces the same TypeScript declarations from the
generated WIT as from the hand-written one (only order and doc comments differ), and the Rust plugin
builds unchanged against the generated WIT. TypeScript types for JS plugins come from `z.infer`, and
the same zod schemas validate the JSON-lines messages. Mapping: object to `record`, string enum to
`enum`, array to `list`, optional result to `option`, integer with range to `u32`/`u64`/`s64`,
number to `f64`, boolean to `bool`, `meta({ id })` to the WIT type name.

What it cannot express without conventions:

- bytes: no zod or JSON Schema type; the spike uses `meta({ wit: "list<u8>" })`;
- integers above 32 bits: WIT `u64` is a `bigint` in JavaScript while zod infers `number` (the host
  converts; or the generator emits `f64` for "safe integer" fields);
- unions: a discriminated union needs a convention to become a `variant` (one payload per case);
- functions, resources (handles with methods) and streams have no zod form; the function table is a
  convention, resources and streams would be hand-written WIT;
- refinements (patterns, lengths) are dropped; WIT has no constraints.

**WIT as the source, TypeScript and zod generated (partly tool-supported).** `jco types` (and
`jco guest-types`) generate the TypeScript declarations from WIT today, so the SDK's _types_ can be
generated with no own code. The zod schemas needed to validate the JSON-lines transport (AGENTS.md
rule 6) have no generator: one would parse WIT (no JSON output in `jco`; it needs the Rust
`wasm-tools component wit --json` or the `wit-parser` crate in the build) and emit zod, estimated 2
to 3 days, plus a Rust tool in the TypeScript build. WIT then also lacks what zod gives fdash today:
value constraints, defaults and descriptions in JSON Schema for forms and docs.

**Recommended source of truth: WIT for the plugin API, with the TypeScript side generated from it**,
as the owner expects, with these rules:

1. The plugin API lives in one `plugin.wit` package in `@fdash-app/contracts` (versioned per ADR-0020;
   capabilities map to WIT interfaces).
2. TypeScript SDK types are generated by `jco types` and committed; a check fails when they are
   stale. No hand-written SDK types for the plugin API.
3. The zod schemas that validate the JSON-lines transport are generated from the same WIT by a small
   own generator (from `wasm-tools component wit --json`), committed and checked the same way; the
   JSON form of `u64` is a JSON number, `list<u8>` never appears inline (ADR-0014: a stream id).
4. Keep the API message-based and coarse (few functions, JSON-like records, byte chunks by stream
   id), which the measurements show is also the fastest through `jco`.

The zod-first direction is the fallback if the WIT-to-zod generator turns out costlier than
estimated: it works today (prototype above) and keeps fdash's "zod at boundaries" rule unchanged.
Either way there is exactly one hand-written definition.

## Developer experience

| Step                                      | Time                 | Notes                                                   |
| ----------------------------------------- | -------------------- | ------------------------------------------------------- |
| JS plugin (esbuild bundle)                | 0.3 s                | Debug with normal Node tools and source maps.           |
| Rust plugin, first build (deps compile)   | 13.7 s               | Then 2.6 to 5 s per change.                             |
| `jco new` + `jco transpile`               | 0.5 s + 0.8 s        | The host can transpile at install time.                 |
| ComponentizeJS (StarlingMonkey / QuickJS) | 2.7 to 6.9 s / 1.2 s | QuickJS lacks `TextEncoder` (a spike bug came from it). |

- Toolchain on disk: `~/.rustup` 510 MB, `~/.cargo` 40 MB (registry 26 MB), Cargo build output for
  the spike 84 MB, spike `node_modules` 214 MB (`componentize-js` 38 MB + 15 MB, `binaryen` 39 MB,
  `jco` 13 MB, rolldown and TypeScript for componentize). None of this is needed by JavaScript
  plugin authors or by fdash at run time (the host needs only `jco transpile` output, or `jco` at
  install time).
- Debugging Wasm: panics and exceptions arrive as `unreachable` traps without a message; no source
  maps through `jco transpile`. Error results in WIT plus a log import are needed for a usable
  experience.
- `wit-bindgen`: one surprise (world-level `use` brings record types into scope but not the enum),
  otherwise direct.

## Risks

- `jco` and ComponentizeJS move fast (jco 1.x, componentize-js 0.x, WASI preview 3 in progress); the
  transpile output format and flags may change. Mitigation: pin versions, transpile at install time.
- A trap poisons the component instance; the host must restart it (same as a crashed process).
- Typed record-heavy WIT interfaces are slow through the JavaScript glue; the API must stay coarse.
- The Node permission model leaves environment variables and the process's own objects reachable
  for JavaScript plugins; this is the trust boundary for JS plugins whatever OQ-6 decides.

## Recommendation for OQ-6

| Option                     | Pros                                                                                                                                                     | Cons                                                                                                                  |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| A. JavaScript only         | Simplest M5; fastest for JS authors (native crypto, 2 ms plans).                                                                                         | One language; adding Wasm later is a second API or a breaking change.                                                 |
| **B. Both, one interface** | Measured: Rust in Wasm is as fast to start and as small in memory as JS, 60 % of native hashing, and a real capability sandbox; JS plugins lose nothing. | M5 grows (WIT, generators, a second loader in the sandbox, about 1 week); Wasm debugging is weaker.                   |
| C. Wasm only               | One runtime, strongest sandbox.                                                                                                                          | JS authors must compile JS to Wasm: 1 to 11 MB per plugin and about 100 times slower byte work. Rejected by the data. |

- **Recommendation: B**, with JavaScript plugins running natively in the Node sandbox (never JS
  compiled to Wasm) and Wasm components (Rust and other compiled languages) loaded through `jco
  transpile` in the same sandbox process; one WIT definition, TypeScript and zod generated from it;
  a coarse message-based API. Build order in M5: the JavaScript host and SDK first (all M5
  acceptance criteria), the Wasm loader behind the same interface afterwards.
- **Confidence:** high that C is wrong and that Rust-in-Wasm is practical; medium on the size of the
  WIT-to-zod generator.
- **Default without an answer:** B as above, WIT as the source of truth; if the WIT-to-zod generator
  costs more than 3 days, fall back to zod as the source with the WIT generated (prototype works).
- **Cost of a later change:** low until third-party plugins exist (only built-in plugins to adapt);
  high afterwards, because the plugin package format and SDK types would change for every plugin.
