# Third-party notices

The renditions plugin is licensed under the AGPL-3.0-or-later (ADR-0030). `dist/server.wasm` is built from Rust crates,
whose licence texts are in `dist/licenses/rust-crates.md`, and from the components below: those that are no crate, and a
crate that ships no text of its own.

| Component                                 | Version | Licence                                      | Text                                                             |
| ----------------------------------------- | ------- | -------------------------------------------- | ---------------------------------------------------------------- |
| libwebp (Google)                          | 1.6.0   | BSD-3-Clause with an additional patent grant | `dist/licenses/libwebp-COPYING`, `dist/licenses/libwebp-PATENTS` |
| `libwebp-sys` (Rust crate around it)      | 0.14.5  | MIT, as declared in its `Cargo.toml`         | below                                                            |
| `emmintrin.h`, `xmmintrin.h` (Emscripten) | 6.0.0   | MIT or NCSA                                  | `dist/licenses/emscripten-LICENSE`                               |

## libwebp-sys

https://github.com/NoXF/libwebp-sys, by XianYou <xianyou.cyq@alibaba-inc.com> and Kornel Lesiński <kornel@geekhood.net>, the authors
named in its `Cargo.toml`. The package declares the MIT licence but ships no licence text and no copyright line,
neither in the package nor in its repository. This is the standard MIT text:

> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
> documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
> rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
> persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
> Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
> WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
> COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
> OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
