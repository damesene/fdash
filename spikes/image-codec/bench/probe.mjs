// Loads each codec under exactly the plugin sandbox flags and renders the 2 MP WebP (the pure
// JavaScript fallback: the 12 MP JPEG) once, to show what loads and what is denied. Then checks
// SVG rasterising in wasm-vips (resvg side module) and that the sandbox denies what it should.
// Usage: node bench/probe.mjs <images-dir>
import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { sandboxFlags, spikeDir } from "./flags.mjs";

const imagesDir = process.argv[2];

function run(flags, script, args, input) {
  return new Promise((done) => {
    const child = spawn(process.execPath, [...flags, script, ...args], {
      stdio: ["pipe", "pipe", "pipe"],
      cwd: spikeDir,
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
    child.on("exit", (code, signal) => {
      clearTimeout(timer);
      done({ code, signal, out, err });
    });
    child.stdin.end(input);
  });
}

const report = [];
const child = join(spikeDir, "bench", "child.mjs");
for (const [codec, image, extra] of [
  ["vips", "photo-2mp.webp", []],
  ["vips", "photo-2mp.webp", ["--allow-worker"]],
  ["jsquash", "photo-2mp.webp", []],
  ["purejs", "photo-12mp.jpg", []],
]) {
  const r = await run(
    [...sandboxFlags, ...extra],
    child,
    [codec, "1"],
    await readFile(join(imagesDir, image)),
  );
  const parsed = r.code === 0 ? JSON.parse(r.out) : undefined;
  const errors = parsed?.runs.filter((x) => x.error).map((x) => x.error) ?? [r.err.slice(-300)];
  const line = {
    codec,
    flags: ["(sandbox)", ...extra].join(" "),
    loads: parsed !== undefined,
    rendered: parsed?.runs.some((x) => !x.error) ?? false,
    errors: [...new Set(errors)],
  };
  report.push(line);
  console.log(JSON.stringify(line));
}

const svg = await run(
  [...sandboxFlags, "--allow-worker"],
  join(spikeDir, "bench", "svg-child.mjs"),
  [],
  await readFile(join(imagesDir, "drawing.svg")),
);
console.log("svg:", svg.out.trim() || svg.err.slice(-400));
report.push({ svg: svg.out.trim() || svg.err.slice(-400) });

const denied = await run(sandboxFlags, join(spikeDir, "bench", "denied-child.mjs"), [], "");
console.log("denied:", denied.out.trim() || denied.err.slice(-400));
report.push({ denied: denied.out.trim() });
const workerEscape = await run(
  [...sandboxFlags, "--allow-worker"],
  join(spikeDir, "bench", "worker-child.mjs"),
  [],
  "",
);
const workerLines = workerEscape.out.trim().split("\n");
console.log("worker with --allow-worker:", workerLines.join(" "));
report.push({ workerWithAllowWorker: workerLines.map((l) => JSON.parse(l)) });
await writeFile(
  join(spikeDir, "results", "probe.json"),
  `${JSON.stringify({ node: process.version, report }, null, 2)}\n`,
);
