# Spike OQ-6: plugin server code as JavaScript or WebAssembly

Throwaway code for the M5 spike. Results and the recommendation are in
[`docs/progress/m5-spike-oq6.md`](../../docs/progress/m5-spike-oq6.md). Not part of the pnpm
workspace, not built or tested by `pnpm check` (Biome still formats and lints it).

## Layout

| Path                   | Content                                                                                      |
| ---------------------- | -------------------------------------------------------------------------------------------- |
| `wit/plugin.wit`       | The plugin interface as a WIT world (hand-written reference).                                |
| `schema/plugin-api.ts` | The same interface in zod; `schema/generate-wit.ts` generates `schema/generated/plugin.wit`. |
| `plugins/js/`          | TypeScript plugin: `core.ts` logic, `native.ts` (node:crypto) and `pure.ts` (@noble/hashes). |
| `plugins/rust/`        | Rust plugin (`wit-bindgen`), built for `wasm32-unknown-unknown` and wrapped as a component.  |
| `plugins/js-wasm/`     | Entry that turns the pure TypeScript build into a component (StarlingMonkey and QuickJS).    |
| `host/`                | The sandbox process: JSON lines on stdio, binary frames on fd 3, loads one variant.          |
| `bench/`               | `smoke.mjs` (equal answers), `bench.mjs` (numbers), `sandbox.mjs` (probes), `sizes.mjs`.     |
| `results/`             | Raw JSON of the measured runs.                                                               |

## Run

```sh
cd spikes/oq6-plugins
npm install                     # esbuild, jco, componentize-js, @noble/hashes, zod
./build.sh                      # needs ~/.cargo/bin (rustup, target wasm32-unknown-unknown)
node bench/smoke.mjs            # every variant gives the same answers
node bench/bench.mjs --only transport,js-native,js-pure,rust
node bench/bench.mjs --only js-sm,js-qjs --stream-mib 64
node bench/sandbox.mjs
node bench/sizes.mjs
node schema/generate-wit.ts > schema/generated/plugin.wit
```
