# Third-party notices

fdash is licensed under the GNU Affero General Public License, version 3 or later (`LICENSE`);
the plugin contract and SDK packages are Apache-2.0 (ADR-0030). It ships components of other
projects, each under its own licence. This file says where their licence texts are in what fdash
ships (the Docker image under `/app`, the desktop app under `resources/core`, or where a path below says so).

| What                                                               | Licence texts                                                                                                                                                                                   |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| npm packages of the plugin host and the desktop app's main process | `THIRD-PARTY-LICENSES.md`, generated at build time from the packages bundled into `apps/*/dist`                                                                                                 |
| Crates of the core, which is written in Rust                       | `THIRD-PARTY-LICENSES-RUST.md`, generated at build time by `cargo-about` from the crates linked into `fdash-server`; the Rust standard library in `licenses/rust-standard-library.html`         |
| Web app bundle (React, Radix UI, TanStack Query, ...)              | `apps/web/dist/THIRD-PARTY-LICENSES.md`, generated at build time from the bundled packages; `thumbhash`, whose package ships no text, in `apps/web/dist/licenses/thumbhash/LICENSE`             |
| Built-in plugin pages (pdf.js, ...)                                | `plugins/<plugin>/dist/ui/THIRD-PARTY-LICENSES.md`, generated at build time; pdf.js's `LICENSE` in `plugins/pdf-viewer/dist/ui/pdfjs/`; `thumbhash` in `plugins/image-viewer/dist/ui/licenses/` |
| Renditions plugin (wasm-vips with libvips, Squoosh codecs)         | `plugins/renditions/THIRD-PARTY-NOTICES.md` and `plugins/renditions/dist/licenses/`, including the LGPL-3.0 and GPL-3.0 texts that cover libvips, glib, libexif and libheif                     |
| Node.js and Debian (Docker image)                                  | Node.js: `/usr/local/LICENSE`; the Debian packages of the `node:26-slim` base: `/usr/share/doc/<package>/copyright`                                                                             |
| Electron and Chromium (desktop app)                                | `LICENSE.electron.txt` and `LICENSES.chromium.html` next to the executable (Linux, Windows)                                                                                                     |
| Node.js (desktop app)                                              | `resources/node/LICENSE`                                                                                                                                                                        |
| libatomic of GCC (desktop app, Linux)                              | `resources/node/lib/GPL-3.0.txt` and `resources/node/lib/COPYING.RUNTIME`, the GCC Runtime Library Exception                                                                                    |

## Corresponding source of the LGPL components

The renditions plugin ships the WebAssembly module and loader of `wasm-vips` 0.0.20 unmodified, as
published by the wasm-vips project, as separate files (`plugins/renditions/dist/vendor/wasm-vips/`)
that the plugin loads at run time: they are not linked into fdash's code and can be replaced by
another build. Their corresponding source, with the build scripts that fetch and build libvips,
glib, libexif and libheif at the versions listed in its `versions.json`, is published by that
project at:

- release: https://github.com/kleisauke/wasm-vips/releases/tag/v0.0.20
- source of that tag (commit `43f66c1e5a2f1dba561bc1aec558cb79ebf0045e`):
  https://github.com/kleisauke/wasm-vips/tree/43f66c1e5a2f1dba561bc1aec558cb79ebf0045e

fdash keeps these links working and checks them at every release (`docs/releasing.md`).

## Corresponding source of libatomic

The Linux desktop app ships `libatomic.so.1` of Debian's package `libatomic1` 14.2.0-19 unmodified, as a
separate file that Node loads and that can be replaced by another build. Its corresponding source, GCC 14.2.0 with
Debian's build files, is published at https://snapshot.debian.org/package/gcc-14/14.2.0-19/.
