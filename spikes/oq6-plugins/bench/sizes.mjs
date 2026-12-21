// Artifact sizes, raw and gzip -9, of what a plugin would ship and what the host would run.
import { readFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";

const sets = {
  "js-native (bundle)": ["dist/js-native/plugin.js"],
  "js-pure (bundle)": ["dist/js-pure/plugin.js"],
  "rust (component)": ["dist/rust/plugin.component.wasm"],
  "rust (transpiled: glue + core)": ["dist/rust/js/plugin.js", "dist/rust/js/plugin.core.wasm"],
  "js-sm (component)": ["dist/js-wasm/plugin.sm.component.wasm"],
  "js-sm (transpiled)": ["dist/js-wasm/sm/plugin.js", "dist/js-wasm/sm/plugin.core.wasm"],
  "js-qjs (component)": ["dist/js-wasm/plugin.qjs.component.wasm"],
  "js-qjs (transpiled)": [
    "dist/js-wasm/qjs/plugin.js",
    "dist/js-wasm/qjs/plugin.core.wasm",
    "dist/js-wasm/qjs/plugin.core2.wasm",
    "dist/js-wasm/qjs/plugin.core3.wasm",
  ],
};
const kib = (n) => `${(n / 1024).toFixed(1)} KiB`;
for (const [name, files] of Object.entries(sets)) {
  let raw = 0;
  let gz = 0;
  for (const f of files) {
    const b = await readFile(new URL(`../${f}`, import.meta.url));
    raw += b.length;
    gz += gzipSync(b, { level: 9 }).length;
  }
  console.log(`| ${name} | ${kib(raw)} | ${kib(gz)} |`);
}
