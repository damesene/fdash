// One measured plugin-like process: `node <permission flags> bench/child.mjs <codec> [svg]`.
// Reads one image from stdin (the plugin host gets file bytes from a stream too), renders every
// size and format a few times and prints one JSON line with timings, sizes and peak RSS.
const codecName = process.argv[2];
const reps = Number(process.argv[3] ?? 3);
const startMs = performance.now(); // time since the process started (Node boot before this)
const codec = await import(`../codecs/${codecName}.mjs`);
const importedMs = performance.now();
await codec.init();
const readyMs = performance.now();
const rssReadyMb = process.memoryUsage().rss / 2 ** 20;

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const input = new Uint8Array(Buffer.concat(chunks));

const formats = codecName === "purejs" ? ["jpeg"] : ["webp", "jpeg"];
const runs = [];
// After a failure the codec may be wedged (wasm-vips waits forever for a thread that never
// started), so the first error ends the process's work.
outer: for (const size of [256, 2048]) {
  for (const format of formats) {
    const times = [];
    let last;
    for (let i = 0; i < reps; i++) {
      const t = performance.now();
      try {
        last = await codec.render(input, size, format);
      } catch (error) {
        last = {
          error: error instanceof Error ? `${error.code ?? ""} ${error.message}`.trim() : String(error),
        };
        break;
      }
      times.push(performance.now() - t);
    }
    runs.push({
      size,
      format,
      ...(last.error === undefined
        ? {
            firstMs: times[0],
            medianMs: [...times].sort((a, b) => a - b)[Math.floor(times.length / 2)],
            width: last.width,
            height: last.height,
            outBytes: last.bytes.length,
            out: Buffer.from(last.bytes).toString("base64"),
          }
        : { error: last.error }),
      peakRssMb: process.resourceUsage().maxRSS / 1024,
    });
    if (last.error !== undefined) break outer;
  }
}
process.stdout.write(
  `${JSON.stringify({
    codec: codecName,
    bootMs: startMs,
    importMs: importedMs - startMs,
    initMs: readyMs - importedMs,
    readyMs,
    rssReadyMb,
    runs,
    peakRssMb: process.resourceUsage().maxRSS / 1024,
  })}\n`,
);
