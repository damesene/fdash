# WebAssembly test plugin

The Rust twin of the JavaScript plugin `tasks` of the conformance suite
(`tooling/conformance/plugins/tasks`), built as a WebAssembly component against
`packages/contracts/wit` ([ADR-0037](../../docs/adr/0037-wasm-component-loader.md)). The cases of
`plugin-isolation.conformance.ts` and `plugin-tasks.conformance.ts` and the tests in
`rust/crates/wasm-host/tests/` run it through the same assertions as the JavaScript plugin: commands
`echo`, `log`, `plan`, `crash` (a panic, so a trap), `hang`, `hog` (memory until there is none left),
`make` (a plan with the operation of the plugin) and
`task-<name>` (also as `start-<name>`); tasks `hash` (file streams and progress, also as `sizes`),
`folders`, `codes` (the error each file ends with), `reread` (a file that changes meanwhile), `ends` (reads past the end of a file), `plan`, `ask`, `kv`, `log`, `functions` (every function fdash offers), `crash`, `hang`, `hog`, `escape` and `foreign` (paths outside of the roots).

`plugin.wasm` is committed because CI has neither the wasm target nor `wasm-tools`. Rebuild it after
changing `src/lib.rs` or the WIT (a test of `tooling/api-guard` fails until then: `plugin.wasm.json` has the hashes of what it was built from). `pnpm api:update --release` keeps a copy for each released version (docs/testing.md "Fingerprints of the APIs"):

```sh
rustup target add wasm32-unknown-unknown   # once
cargo install wasm-tools --locked          # once
tooling/wasm-test-plugin/build.sh
```

Build output goes to `.test-tmp/wasm-test-plugin`. Not part of the pnpm workspace.
