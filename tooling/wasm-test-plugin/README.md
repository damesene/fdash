# WebAssembly test plugin

The Rust twin of the JavaScript test plugin of the plugin process tests
(`apps/server/src/test-support/plugin-fixtures.ts`), built as a WebAssembly component against
`packages/contracts/wit` ([ADR-0037](../../docs/adr/0037-wasm-component-loader.md)). The process
tests (`plugin-isolation.process.test.ts`, `plugin-tasks.process.test.ts`) and the loader tests in
`apps/plugin-host/src/wasm/` run it through the same assertions as the JavaScript plugin: commands
`echo`, `plan`, `crash` (a panic, so a trap), `hang`, `hog` (memory until there is none left) and
`task-<name>`; tasks `hash` (file streams and progress), `plan`, `ask`, `kv`, `crash`, `hang`, `hog`,
`escape` and `foreign` (paths outside of the roots). The conformance suite runs it as the twin of its
plugin `tasks`, whose names it knows too (`start-<name>`, `sizes` for `hash`).

`plugin.wasm` is committed because CI has neither the wasm target nor `wasm-tools`. Rebuild it after
changing `src/lib.rs` or the WIT (the loader refuses a component of another package version, so the
tests fail until then):

```sh
rustup target add wasm32-unknown-unknown   # once
cargo install wasm-tools --locked          # once
tooling/wasm-test-plugin/build.sh
```

Build output goes to `.test-tmp/wasm-test-plugin`. Not part of the pnpm workspace.
