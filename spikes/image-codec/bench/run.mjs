// Runs every codec on every image, one child process at a time, and verifies the outputs by
// decoding them again (wasm-vips, unrestricted). Writes results/<name>.json and the outputs to the
// folder given as the second argument (for a visual check).
// Usage: node bench/run.mjs <images-dir> <out-dir> [codec,...]
import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import Vips from "wasm-vips";
import { sandboxFlags, spikeDir } from "./flags.mjs";

const [imagesDir, outDir, only] = process.argv.slice(2);
const images = ["photo-12mp.jpg", "alpha-4000x3000.png", "photo-2mp.webp"];
const setups = [
  { codec: "vips", flags: [...sandboxFlags, "--allow-worker"] },
  { codec: "jsquash", flags: sandboxFlags },
  { codec: "jsquash-lean", flags: sandboxFlags },
  { codec: "purejs", flags: sandboxFlags },
].filter((s) => only === undefined || only.split(",").includes(s.codec));

function runChild(flags, args, input) {
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, [...flags, join(spikeDir, "bench", "child.mjs"), ...args], {
      stdio: ["pipe", "pipe", "pipe"],
      cwd: spikeDir,
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("exit", (code, signal) => resolvePromise({ code, signal, out, err }));
    child.stdin.end(input);
  });
}

await mkdir(outDir, { recursive: true });
const vips = await Vips({ dynamicLibraries: [] });
const results = [];
for (const setup of setups) {
  for (const image of images) {
    const input = await readFile(join(imagesDir, image));
    const r = await runChild(setup.flags, [setup.codec], input);
    if (r.code !== 0) {
      results.push({
        codec: setup.codec,
        image,
        failed: { code: r.code, signal: r.signal, stderr: r.err.slice(-500) },
      });
      console.log(setup.codec, image, "FAILED", r.code, r.signal, r.err.slice(-300));
      continue;
    }
    const row = JSON.parse(r.out);
    for (const run of row.runs) {
      if (run.out === undefined) continue;
      const bytes = Buffer.from(run.out, "base64");
      delete run.out;
      const name = `${setup.codec}-${image.replace(/\..*$/, "")}-${run.size}.${run.format === "jpeg" ? "jpg" : "webp"}`;
      await writeFile(join(outDir, name), bytes);
      const check = vips.Image.newFromBuffer(bytes);
      run.verified = check.width === run.width && check.height === run.height;
      check.delete();
    }
    delete row.codec;
    results.push({ codec: setup.codec, image, ...row });
    console.log(
      setup.codec.padEnd(8),
      image.padEnd(22),
      `ready ${row.readyMs.toFixed(0)} ms (init ${row.initMs.toFixed(0)}), peak ${row.peakRssMb.toFixed(0)} MB`,
      row.runs
        .map((x) =>
          x.error
            ? `${x.size}/${x.format}: ${x.error}`
            : `${x.size}/${x.format}: ${x.medianMs.toFixed(0)} ms ${x.outBytes} B ${x.verified ? "ok" : "BAD"}`,
        )
        .join("; "),
    );
  }
}
await mkdir(join(spikeDir, "results"), { recursive: true });
await writeFile(
  join(spikeDir, "results", `bench-${only ?? "all"}.json`),
  `${JSON.stringify({ node: process.version, results }, null, 2)}\n`,
);
