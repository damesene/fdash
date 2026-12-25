# WebAssembly test plugin

The Rust twin of the JavaScript plugin `tasks` of the conformance suite
(`tooling/conformance/plugins/tasks`), built as a WebAssembly component against
`packages/contracts/wit` ([ADR-0037](../../docs/adr/0037-wasm-component-loader.md)). The cases of
`plugin-isolation.conformance.ts` and `plugin-tasks.conformance.ts` and the tests in
`rust/crates/wasm-host/tests/` run it through the same assertions as the JavaScript plugin: commands
`echo`, `log`, `plan`, `crash` (a panic, so a trap), `hang`, `hog` (memory until there is none left) and
`task-<name>` (also as `start-<name>`); tasks `hash` (file streams and progress, also as `sizes`),
`folders`, `plan`, `ask`, `kv`, `log`, `functions` (every function fdash offers), `crash`, `hang`, `hog`, `escape` and `foreign` (paths outside of the roots).

`plugin.wasm` is committed because CI has neither the wasm target nor `wasm-tools`. Rebuild it after
changing `src/lib.rs` or the WIT (the loader refuses a component of another package version, so the
tests fail until then):

```sh
rustup target add wasm32-unknown-unknown   # once
cargo install wasm-tools --locked          # once
tooling/wasm-test-plugin/build.sh
```

Build output goes to `.test-tmp/wasm-test-plugin`. Not part of the pnpm workspace.
