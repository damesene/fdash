# Third-party notices

The renditions plugin is licensed under the AGPL-3.0-or-later (ADR-0030). Its build bundles or
ships the following components, each under its own licence; the texts are in `dist/licenses/`.

| Component                               | Version | Licence                                                                                                                                                          | Where                                |
| --------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `wasm-vips` (libvips and its libraries) | 0.0.20  | MIT wrapper; libvips, glib, libexif, libheif LGPL-3.0 (via "or later"); others BSD, MIT, zlib, libpng (list in `dist/licenses/wasm-vips/THIRD-PARTY-NOTICES.md`) | `dist/vendor/wasm-vips/`, unmodified |
| `@jsquash/jpeg` (MozJPEG)               | 1.6.0   | Apache-2.0; codec: IJG, BSD-3-Clause, zlib                                                                                                                       | bundled                              |
| `@jsquash/png` (Rust `png` crate)       | 3.1.1   | Apache-2.0; codec: BSD-3-Clause text as shipped                                                                                                                  | bundled                              |
| `@jsquash/webp` (libwebp)               | 1.5.0   | Apache-2.0; codec: BSD-3-Clause                                                                                                                                  | bundled                              |
| `@jsquash/resize` (Rust `resize` crate) | 2.1.1   | Apache-2.0; codec: MIT                                                                                                                                           | bundled                              |
| `wasm-feature-detect`                   | 1.10.1  | Apache-2.0                                                                                                                                                       | bundled                              |
| `thumbhash`                             | 0.1.1   | MIT (declared in its `package.json`; the package ships no licence text), https://github.com/evanw/thumbhash                                                      | bundled                              |

The LGPL components of `wasm-vips` are shipped as the unmodified WebAssembly module and loader
published by the `wasm-vips` project (https://github.com/kleisauke/wasm-vips, version 0.0.20), which
also publishes their source; they can be replaced by another build by replacing the files in
`dist/vendor/wasm-vips/`. fdash then no longer recognises the package as the one it shipped, so it
grants no worker threads and the plugin uses the Squoosh codecs (ADR-0034).
