# Built-in plugins

Built-in plugins live here, one folder per plugin, and use exactly the same package format and SDK as
external plugins (brief section 8.3). They may import `@fdash-app/plugin-sdk` only.

| Folder         | What it contributes                                                                          |
| -------------- | -------------------------------------------------------------------------------------------- |
| `archive-zip`  | Zip archives opened as folders, unpack, pack and folder downloads (VFS provider, operations) |
| `checksum`     | SHA-256 checksums of the selected files as a report (a command and a task)                   |
| `renditions`   | Thumbnails and previews of JPEG, PNG and WebP images                                         |
| `file-types`   | The default file types and their icons (declarative only, no code)                           |
| `text-viewer`  | The text viewer (a page)                                                                     |
| `image-viewer` | The image viewer (a page)                                                                    |
| `pdf-viewer`   | The PDF viewer with pdf.js (a page)                                                          |

They are built with Vite like every plugin (ADR-0035, `docs/plugins.md`): `src/server.ts` into
`dist/server.js`, pages from `ui/` into `dist/ui/`; the image ships the folders, not packages.

`archive-zip`, `checksum` and `renditions` are written in Rust (ADR-0042) with `packages/fdash-plugin-sdk` and built into the WebAssembly components
`dist/server.wasm` by `tooling/rust-plugins/build-plugins.mjs`, which `pnpm build` calls. That needs Rust with the target
`wasm32-unknown-unknown`, and clang 16 or newer for `renditions` (docs/testing.md "Plugins in Rust"). `Cargo.toml` here is the workspace of these plugins, with the versions of their crates;
`pnpm test:rust-plugins` checks and tests them. `src/server.ts` beside `src/lib.rs` is the form before, kept until both
are measured: `node tooling/rust-plugins/build-javascript.mjs` builds it.
