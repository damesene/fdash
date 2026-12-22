// Prints the Markdown results table from results/bench-*.json.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { spikeDir } from "./flags.mjs";

const dir = join(spikeDir, "results");
const rows = [];
for (const file of (await readdir(dir)).filter((f) => f.startsWith("bench-")).sort()) {
  const { results } = JSON.parse(await readFile(join(dir, file), "utf8"));
  for (const r of results) {
    if (r.runs === undefined) continue;
    const cell = (size, format) => {
      const x = r.runs.find((y) => y.size === size && y.format === format);
      if (x === undefined) return "n/a";
      if (x.error !== undefined) return "fails";
      return `${x.medianMs.toFixed(0)} ms, ${(x.outBytes / 1024).toFixed(0)} KiB`;
    };
    const first = r.runs.find((y) => y.error === undefined);
    rows.push(
      `| ${r.codec} | ${r.image} | ${r.readyMs.toFixed(0)} (${r.initMs.toFixed(0)}) | ${cell(256, "webp")} | ${cell(256, "jpeg")} | ${cell(2048, "webp")} | ${cell(2048, "jpeg")} | ${first ? first.peakRssMb.toFixed(0) : "n/a"} | ${r.peakRssMb.toFixed(0)} |`,
    );
  }
}
console.log(
  "| Codec | Image | Ready ms (codec init) | 256 WebP | 256 JPEG | 2048 WebP | 2048 JPEG | Peak RSS after 1st op, MB | Peak RSS all ops, MB |",
);
console.log("| --- | --- | --: | --: | --: | --: | --: | --: | --: |");
for (const row of rows) console.log(row);
