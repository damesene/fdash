# Third-party notices

The renditions plugin is licensed under the AGPL-3.0-or-later (ADR-0030). Its build bundles or
ships the following components, each under its own licence; the texts are in `dist/licenses/`
(`dist/licenses/wasm-vips/` also holds the LGPL-3.0 and GPL-3.0 texts that cover libvips, glib,
libexif and libheif).

| Component                               | Version | Licence                                                                                                                                                          | Where                                |
| --------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `wasm-vips` (libvips and its libraries) | 0.0.20  | MIT wrapper; libvips, glib, libexif, libheif LGPL-3.0 (via "or later"); others BSD, MIT, zlib, libpng (list in `dist/licenses/wasm-vips/THIRD-PARTY-NOTICES.md`) | `dist/vendor/wasm-vips/`, unmodified |
| `@jsquash/jpeg` (MozJPEG)               | 1.6.0   | Apache-2.0; codec: IJG, BSD-3-Clause, zlib                                                                                                                       | bundled                              |
| `@jsquash/png` (Rust `png` crate)       | 3.1.1   | Apache-2.0; codec: BSD-3-Clause text as shipped                                                                                                                  | bundled                              |
| `@jsquash/webp` (libwebp)               | 1.5.0   | Apache-2.0; codec: BSD-3-Clause                                                                                                                                  | bundled                              |
| `@jsquash/resize` (Rust `resize` crate) | 2.1.1   | Apache-2.0; codec: MIT                                                                                                                                           | bundled                              |
| `wasm-feature-detect`                   | 1.10.1  | Apache-2.0                                                                                                                                                       | bundled                              |
| `thumbhash`                             | 0.1.1   | MIT (declared in its `package.json`; the package ships no text, so `dist/licenses/thumbhash/` holds the project's), https://github.com/evanw/thumbhash           | bundled                              |

The LGPL components of `wasm-vips` (libvips, glib, libexif, libheif) are shipped as the unmodified
WebAssembly module and loader published by the `wasm-vips` project, version 0.0.20, as separate
files in `dist/vendor/wasm-vips/` that the plugin loads at run time; they are not bundled into
`server.js`. Their corresponding source and build scripts are published by that project at
https://github.com/kleisauke/wasm-vips/releases/tag/v0.0.20 (tag `v0.0.20`, commit
`43f66c1e5a2f1dba561bc1aec558cb79ebf0045e`,
https://github.com/kleisauke/wasm-vips/tree/43f66c1e5a2f1dba561bc1aec558cb79ebf0045e). The files
can be replaced by another build; fdash then no longer recognises the package as the one it
shipped, so it grants no worker threads and the plugin uses the Squoosh codecs (ADR-0034).
