// Cost of shipping the Squoosh .wasm files inlined as base64 in the plugin bundle instead of as
// source phase imports: decode plus compile time for all of them. Runs unrestricted (reads files
// only to build the strings).
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { spikeDir } from "./flags.mjs";

const files = [
  "@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm",
  "@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm",
  "@jsquash/png/codec/pkg/squoosh_png_bg.wasm",
  "@jsquash/webp/codec/dec/webp_dec.wasm",
  "@jsquash/webp/codec/enc/webp_enc_simd.wasm",
  "@jsquash/resize/lib/resize/pkg/squoosh_resize_bg.wasm",
];
const strings = await Promise.all(
  files.map(async (f) => (await readFile(join(spikeDir, "node_modules", f))).toString("base64")),
);
const t = performance.now();
await Promise.all(strings.map((s) => WebAssembly.compile(Buffer.from(s, "base64"))));
console.log(
  JSON.stringify({
    base64Chars: strings.reduce((n, s) => n + s.length, 0),
    decodeAndCompileMs: performance.now() - t,
  }),
);
