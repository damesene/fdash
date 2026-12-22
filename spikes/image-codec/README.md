# Spike: a WebAssembly image codec in the plugin sandbox

Half-day feasibility check before renditions phase 1 (ADR-0034, amendment "common images in phase
1"): can a JavaScript plugin's server code, in the plugin host and in a job's plugin sandbox (Node
permission model, no worker threads, no network, no native addons, offline), decode JPEG, PNG and
WebP and encode a resized WebP and JPEG with a WebAssembly codec? Candidates: `wasm-vips`, then
the Squoosh codecs (`@jsquash/*`), against a pure JavaScript fallback (`jpeg-js`, `pngjs`, an
area-average resizer). Throwaway code: not part of the pnpm workspace, not built or tested by
`pnpm check` (Biome still formats and lints it), like `spikes/oq6-plugins`.

## Answer

**Yes, with the Squoosh codecs; not with `wasm-vips`.**

- `@jsquash/*` loads and renders under exactly the flags fdash gives a plugin process today
  (`--permission --allow-fs-read=<app> --allow-fs-read=<plugin>`, nothing else). Each `.wasm`
  comes in through a source phase import (`import source m from "./x.wasm"`), so plugin code never
  calls `fs`, and the repository's Vite 8 inlines such an import into the bundle as base64 (checked:
  the built `server.js` runs under the same flags). No flag or loader change in fdash is needed.
- `wasm-vips` loads but every operation fails with `ERR_ACCESS_DENIED` ("Use --allow-worker"):
  libvips is built with pthreads and Emscripten starts a worker thread on the first pipeline, even
  with `concurrency(1)`. After the failure the module is wedged: the next call hung until the
  probe killed it after 3 minutes. Adding `--allow-worker` makes it work, but **`--allow-worker`
  breaks the sandbox**: a plugin can start `new Worker(code, { eval: true, execArgv: [] })` and
  that worker runs without the permission model (it read `/etc/hostname` and spawned a process in
  the probe). So `wasm-vips` is out unless fdash accepts that hole or someone builds libvips
  without threads.

## Setup

Node v26.15.0, Intel i3-9100 (3.6 GHz, 3 CPUs available to the container, shared with other
work), Linux. One child process per codec and image, started with the sandbox flags
(`bench/flags.mjs`; `wasm-vips` additionally with `--allow-worker` to get numbers at all). The
image comes in on stdin (the plugin sandbox gets file bytes from a stream too). Each size and
format is rendered three times; the table shows the median. The parent decodes every output again
with `wasm-vips` (unrestricted) and checks the dimensions: all outputs were valid and had the
expected size.

Generated images (`bench/generate.mjs`, written to `.test-tmp/`, not committed):

| Image                 | Size                       | Notes                                                                       |
| --------------------- | -------------------------- | --------------------------------------------------------------------------- |
| `photo-12mp.jpg`      | 4000 x 3000, Q 90, 5.8 MiB | Gradients, Perlin texture, Gaussian noise: compresses like a photo.         |
| `alpha-4000x3000.png` | 4000 x 3000 RGBA, 38 MiB   | The same texture plus an alpha channel; nearly incompressible (worst case). |
| `photo-2mp.webp`      | 1732 x 1155, Q 82, 0.7 MiB | The same texture.                                                           |
| `drawing.svg`         | 400 x 300                  | Gradient, circle, text: for the SVG check only.                             |

Settings: WebP quality 80, JPEG quality 82; `wasm-vips` uses `thumbnail_buffer` (shrink-on-load
for JPEG and WebP); `jsquash` decodes in full, resizes with Lanczos3 (premultiplied alpha, in
linear light; `jsquash-lean` in gamma space) and encodes with libwebp and MozJPEG; `purejs`
decodes in full, area-averages and encodes with `jpeg-js` (JPEG only, no WebP at all).

## Results

Ready = time from process start (Node boot included) until the codec is initialised; in brackets
the codec's own import and init. Peak RSS is the process high-water mark, after the first size and
format (three renders) and after all of them.

| Codec          | Image               | Ready ms (init) |        256 WebP |       256 JPEG |         2048 WebP |        2048 JPEG | Peak RSS after 1st, MB | Peak RSS all, MB |
| -------------- | ------------------- | --------------: | --------------: | -------------: | ----------------: | ---------------: | ---------------------: | ---------------: |
| vips (+worker) | photo-12mp.jpg      |        105 (50) |   138 ms, 3 KiB |  125 ms, 5 KiB |   758 ms, 627 KiB |  290 ms, 674 KiB |                    187 |              227 |
| vips (+worker) | alpha-4000x3000.png |         99 (48) |  368 ms, 31 KiB | 312 ms, 13 KiB | 1953 ms, 1033 KiB |  441 ms, 625 KiB |                    354 |              451 |
| vips (+worker) | photo-2mp.webp      |        115 (56) |    72 ms, 2 KiB |   65 ms, 5 KiB |   404 ms, 667 KiB |  104 ms, 713 KiB |                    151 |              229 |
| jsquash        | photo-12mp.jpg      |         87 (36) |   618 ms, 2 KiB |  591 ms, 4 KiB |  2248 ms, 625 KiB | 2332 ms, 433 KiB |                    494 |              828 |
| jsquash        | alpha-4000x3000.png |         87 (39) |  893 ms, 29 KiB |  869 ms, 4 KiB | 3492 ms, 1084 KiB | 2571 ms, 429 KiB |                    646 |              967 |
| jsquash        | photo-2mp.webp      |         85 (38) |   154 ms, 2 KiB |  150 ms, 3 KiB |   430 ms, 667 KiB |  711 ms, 496 KiB |                    152 |              248 |
| jsquash-lean   | photo-12mp.jpg      |         87 (42) |   570 ms, 2 KiB |  590 ms, 4 KiB |  1300 ms, 643 KiB | 1547 ms, 433 KiB |                    493 |              803 |
| jsquash-lean   | alpha-4000x3000.png |         80 (36) |  885 ms, 29 KiB |  865 ms, 4 KiB | 2765 ms, 1104 KiB | 1861 ms, 430 KiB |                    637 |              965 |
| jsquash-lean   | photo-2mp.webp      |         93 (51) |   141 ms, 2 KiB |  141 ms, 3 KiB |   437 ms, 667 KiB |  712 ms, 496 KiB |                    144 |              238 |
| purejs         | photo-12mp.jpg      |          57 (0) |             n/a | 1403 ms, 6 KiB |               n/a | 1699 ms, 803 KiB |                    589 |              648 |
| purejs         | alpha-4000x3000.png |          44 (0) |             n/a |  616 ms, 6 KiB |               n/a |  889 ms, 795 KiB |                    383 |              434 |
| purejs         | photo-2mp.webp      |          39 (0) | fails (no WebP) |          fails |               n/a |            fails |                    n/a |               60 |

Raw data: `results/bench-*.json`; permission probes: `results/probe.json`.

Observations:

- **Time is dominated by the full-resolution decode** for `jsquash`: 12 MP JPEG to 256 px takes
  about 0.6 s against 0.13 s for libvips, which decodes JPEG at 1/8 scale (DCT scaling). MozJPEG
  supports DCT scaling, but the `@jsquash/jpeg` build does not expose it.
- **Linear-light resizing costs** about 0.9 s at 2048 px on 12 MP (`jsquash` against
  `jsquash-lean`) and saves no memory.
- **Memory grows and never shrinks.** WebAssembly memory only grows, and each Emscripten module
  has its own heap, so a 12 MP image costs about 500 MB on the first renders (about 37 bytes per
  pixel above the 54 MB idle process) and the process kept growing to 800 to 970 MB over twelve
  renders. `wasm-vips` stays near 230 MB for photos (it streams), 450 MB for the large PNG.
- **Output sizes are comparable**; MozJPEG (`jsquash`) gives the smallest JPEGs (433 KiB against
  674 KiB for libvips at 2048 px), `jpeg-js` the largest. JPEG output drops alpha (the PNG's
  transparent areas become black or are lost), so renditions of images with alpha must be WebP
  (or PNG).
- **Startup is cheap**: under 100 ms from process start for every candidate; compiling all six
  Squoosh modules from inlined base64 takes about 7 ms (`bench/inline-wasm.mjs`).
- **The pure JavaScript fallback** is not much slower than `jsquash` on 256 px, but has no WebP
  decoder or encoder, `pngjs` decodes synchronously (`zlib.inflateSync`) and its peak memory is in
  the same range. It is a fallback, not a choice.

### Permission probes (`bench/probe.mjs`)

| Check (sandbox flags unless stated)                                             | Result                                                                       |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `wasm-vips` loads                                                               | yes (initialises, 50 ms)                                                     |
| `wasm-vips` renders                                                             | no: `ERR_ACCESS_DENIED`, needs `--allow-worker`; then hangs on the next call |
| `wasm-vips` with `--allow-worker`                                               | renders                                                                      |
| `jsquash` loads and renders (`import source` for every `.wasm`)                 | yes                                                                          |
| `purejs` loads and renders                                                      | yes (JPEG and PNG)                                                           |
| read `/etc/hostname`, write into the plugin folder, start a worker or a process | all denied                                                                   |
| shared WebAssembly memory (`shared: true`)                                      | allowed (no threads to use it, though)                                       |
| worker with `--allow-worker`, inherited `execArgv`                              | stays sandboxed                                                              |
| worker with `--allow-worker` and `execArgv: []`                                 | **escapes**: reads `/etc/hostname`, spawns processes                         |
| `wasm-vips` SVG (resvg side module, with `--allow-worker`)                      | 1024 x 768 RGBA PNG in 290 ms (init 110 ms)                                  |

### SVG rasterising

Only `wasm-vips` includes it (`vips-resvg.wasm`, resvg 0.50, MIT). The Squoosh codecs have none.
For image conversion later, `resvg` itself is available as a standalone WebAssembly build
(`@resvg/resvg-wasm`); its licence and behaviour were not checked here.

## Licences and sizes

| Component                         | Version | Licence                                                                                                                               | Shipped `.wasm` (gzip)                                        |
| --------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `@jsquash/jpeg` (MozJPEG)         | 1.6.0   | Apache-2.0; codec: IJG, BSD-3-Clause, zlib                                                                                            | 163 + 246 KiB (62 + 58)                                       |
| `@jsquash/png` (Rust `png` crate) | 3.1.1   | Apache-2.0; codec licence file is a BSD text (see risks)                                                                              | 177 KiB (83)                                                  |
| `@jsquash/webp` (libwebp)         | 1.5.0   | Apache-2.0; codec: BSD-3-Clause (Google)                                                                                              | 135 + 338 KiB (48 + 123)                                      |
| `@jsquash/resize` (Rust `resize`) | 2.1.1   | Apache-2.0; codec: MIT                                                                                                                | 34 KiB (17)                                                   |
| `wasm-feature-detect`             | 1.10.1  | Apache-2.0 (dependency of `@jsquash/webp`)                                                                                            | none                                                          |
| `wasm-vips`                       | 0.0.20  | MIT wrapper; libvips, glib, libexif, libheif LGPL (v3 via "or later"), others BSD, MIT, zlib, libpng; aom with the AOM patent licence | 4.7 MiB (1.9), resvg 1.1 MiB (0.4), JS 97 KiB; 12 MiB package |
| `jpeg-js`                         | 0.4.4   | BSD-3-Clause                                                                                                                          | none (74 KiB JS)                                              |
| `pngjs`                           | 7.0.0   | MIT                                                                                                                                   | none (635 KiB package)                                        |

The Squoosh set fits a plugin easily (about 1.1 MiB of `.wasm`, 1.5 MB as inlined base64, 0.4 MiB
gzipped), and every licence is permissive and compatible with shipping inside an AGPL plugin
(ADR-0030); the notices must be listed with the plugin. `wasm-vips` would bring LGPL components
(compatible with AGPL, but each must be listed, with its source offer).

## Recommendation

**Use the Squoosh codecs (`@jsquash/jpeg`, `png`, `webp`, `resize`) for renditions phase 1.**
Confidence: high that it works in the sandbox as it is (measured under the real flags, bundled with
the repository's Vite); medium that the speed is good enough for list thumbnails of large photos
(0.6 s per 12 MP JPEG on this CPU, before caching), which the EXIF thumbnail path of phase 1
already covers for most camera photos.

How to load it:

- Plugin server code imports each `.wasm` with `import source wasm from "<pkg>/x.wasm"` and
  passes the `WebAssembly.Module` to the codec's `init(module)` (`codecs/jsquash.mjs`). Vite 8
  inlines the module as base64 in `dist/server.js`; no `fs`, no `fetch`, no flag change.
- Import the SIMD WebP encoder directly (the package would otherwise pick it through
  `wasm-feature-detect`; Node 26 has SIMD).
- Define a minimal `ImageData` class on `globalThis` before the codecs run (Node has none).

Limits to start with (to confirm in phase 1 on real photos):

- **One render at a time per process**, and **recycle the process** when its RSS passes about
  600 MB after a render (WebAssembly memory never shrinks). Keep it warm otherwise: start-up is
  under 100 ms but not free.
- **Megapixel cap of about 24 MP** on the input (read from the header before decoding: JPEG SOF,
  PNG IHDR, WebP VP8/VP8L/VP8X), which keeps a render under about 1 GB. Larger images get the EXIF
  thumbnail if they have one, else the type icon (a cached failure, ADR-0034).
- **Input size cap** (for example 64 MiB) and the core's call timeout (a few seconds; 12 MP to
  2048 px takes 1.3 to 2.6 s here).
- **WebP output** for every rendition (keeps alpha); JPEG only if a client needs it. Resize in
  gamma space (`linearRGB: false`): 40 % faster at 2048 px, and the difference is hard to see at
  thumbnail sizes.

## Risks

- **Speed on large photos** without DCT scaling. Mitigations: EXIF thumbnails first, the cache,
  rendering only rows in view; later a custom MozJPEG build that exposes `scale_num/scale_denom`
  (Emscripten, same licences) for up to 8 times less decoding work.
- **Memory**: about 40 bytes per input pixel at peak and no shrinking; the cap and process
  recycling above are needed, not optional.
- **Colour and orientation**: the Squoosh decoders ignore ICC profiles (wide-gamut photos shift
  slightly) and the EXIF orientation handling of `@jsquash/jpeg` (`preserveOrientation: false` by
  default) was not checked. CMYK JPEG, 16-bit PNG, progressive JPEG, animated WebP and broken
  files were not tested.
- **Maintenance**: `@jsquash/*` is a small community project re-packaging Squoosh's codecs; pin
  versions and keep the build reproducible (the codecs are plain Emscripten or wasm-bindgen
  builds and could be rebuilt if it stops).
- **`@jsquash/png` licence file**: its `LICENSE.codec.md` holds a BSD text from Google rather
  than the Rust `png` crate's MIT/Apache-2.0; check the source before listing notices.
- **Decoding untrusted files** stays inside the sandbox process; a codec bug can at worst crash or
  hang that process (WebAssembly is memory-safe towards the host), which the core already kills.
- **`--allow-worker` must not be granted** to plugin processes for any codec: with it, a plugin can
  start a worker without the permission model.

## What phase 1 needs

1. The rendition plugin's server operation: header sniffing and dimension parsing (cap check),
   decode with `@jsquash/*`, resize, WebP encode, ThumbHash from the smallest image, failures as
   values the core caches.
2. The plugin build: Vite with `import source` for the `.wasm` files (as tested), the `ImageData`
   shim, third-party notices for MozJPEG, libwebp, the `png` and `resize` crates and `@jsquash`.
3. In the core: a per-process RSS check and recycle for the rendition sandbox, the input size and
   megapixel limits in the rendition policy, and the call timeout.
4. Tests with real camera files: EXIF orientation, ICC, CMYK, progressive, 16-bit PNG, animated
   WebP, truncated and hostile files (a 60,000 x 60,000 header).

## Not verified

- Behaviour inside the real fdash plugin host and job sandbox processes (the probes used the same
  Node flags in a stand-alone child, not `apps/plugin-host`); the plugin host's call and stream
  plumbing for image bytes.
- Timings on other CPUs (ARM, NAS-class) and with several renders in parallel processes.
- `@resvg/resvg-wasm` for SVG, and image quality beyond dimensions, sizes and a visual glance at
  the 256 px outputs.
- Peak RSS of a single render in a fresh process (the table's first column covers three renders).

## Layout and run

| Path                    | Content                                                                           |
| ----------------------- | --------------------------------------------------------------------------------- |
| `codecs/`               | One module per candidate: `init()` and `render(bytes, size, format)`.             |
| `bench/generate.mjs`    | Writes the test images.                                                           |
| `bench/flags.mjs`       | The sandbox flags (as `ForkProcessLauncher` builds them).                         |
| `bench/child.mjs`       | One measured plugin-like process.                                                 |
| `bench/run.mjs`         | Runs every codec on every image, verifies outputs, writes `results/bench-*.json`. |
| `bench/probe.mjs`       | Permission probes (`denied-child.mjs`, `worker-child.mjs`, `svg-child.mjs`).      |
| `bench/inline-wasm.mjs` | Cost of inlined base64 `.wasm`.                                                   |
| `bench/table.mjs`       | Prints the results table.                                                         |

```sh
cd spikes/image-codec
npm install
IMG=../../.test-tmp/image-codec/images OUT=../../.test-tmp/image-codec/out
node bench/generate.mjs $IMG
node bench/run.mjs $IMG $OUT            # or: node bench/run.mjs $IMG $OUT jsquash
node bench/probe.mjs $IMG
node bench/table.mjs
```
