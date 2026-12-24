# Rust guest of the plugin runtime WIT

Proof that the one definition of the plugin runtime interface (`packages/contracts/wit`,
[ADR-0023](../../docs/adr/0023-plugin-runtime-interface-in-wit.md)) builds a WebAssembly plugin in
Rust with `wit-bindgen`, next to the TypeScript types and zod schemas that `pnpm gen:plugin-runtime`
generates from it. `src/lib.rs` implements every guest interface of the world `plugin` and calls
host imports (`log`, `kv`, `bytes`).

Not part of the pnpm workspace and not built in CI (which has neither the wasm target nor `wasm-tools`). Run it locally after changing
the WIT:

```sh
rustup target add wasm32-unknown-unknown   # once
cargo install wasm-tools --locked          # once
tooling/wit-rust-guest/build.sh
```

`build.sh` checks the WIT with the reference parser (`wasm-tools component wit`), compares its
model with the one the Node generator reads (`cross-check.mjs`), builds the crate for
`wasm32-unknown-unknown`, wraps it with `wasm-tools component new` and validates the component
(about 125 KB; it imports only the host interfaces it uses). Output goes to `.test-tmp/`.

A real plugin targets its own world, the base world plus the guest interfaces it contributes:

```wit
world acme-zip {
  include fdash:plugin/base@0.5.0;
  export fdash:plugin/vfs@0.5.0;
  export fdash:plugin/operations@0.5.0;
}
```
