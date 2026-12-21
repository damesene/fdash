// Measures every variant in its sandbox process. Usage:
//   node bench/bench.mjs [--cold 10] [--runs 3] [--stream-mib 1024] [--only rust,js-native]
// Writes results/<variant>.json and prints median [min..max] per metric.
import { mkdir, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { VARIANTS } from "../host/load-plugin.mjs";
import { startHost } from "./client.mjs";
import { chunks, makeEntries } from "./workload.mjs";

const { values } = parseArgs({
  options: {
    cold: { type: "string", default: "10" },
    runs: { type: "string", default: "3" },
    "stream-mib": { type: "string", default: "1024" },
    only: { type: "string" },
  },
});
const variants = values.only?.split(",") ?? VARIANTS;
const ms = (from) => Number(process.hrtime.bigint() - from) / 1e6;
const entries = makeEntries(10_000);

async function cold(variant) {
  const h = startHost(variant);
  await h.call("ping", { n: 1 });
  const startMs = ms(h.started);
  const mem = await h.call("memory");
  await h.stop();
  return { startMs, loadMs: mem.loadMs, idleRssMiB: mem.rss / 2 ** 20 };
}

async function heavy(variant, streamMiB) {
  const h = startHost(variant);
  await h.call("ping", { n: 1 });
  const inProcess = await h.call("pingLoop", { count: 10_000 });
  let t = process.hrtime.bigint();
  for (let i = 0; i < 10_000; i++) await h.call("ping", { n: i });
  const ipc10kMs = ms(t);
  const plans = [];
  for (let i = 0; i < 3; i++) {
    t = process.hrtime.bigint();
    const r = await h.call("plan", { entries });
    plans.push({ e2eMs: ms(t), pluginMs: r.pluginMs });
  }
  const entriesJson = JSON.stringify(entries);
  const jsonPlans = [];
  for (let i = 0; i < 3; i++) {
    t = process.hrtime.bigint();
    const r = await h.call("planJson", { entries: entriesJson });
    JSON.parse(r.ops);
    jsonPlans.push({ e2eMs: ms(t), pluginMs: r.pluginMs });
  }
  t = process.hrtime.bigint();
  const hash = await h.hashStream(chunks(streamMiB * 2 ** 20));
  const streamS = ms(t) / 1000;
  const peakRssMiB = (await h.peakRssKiB()) / 1024;
  await h.stop();
  return {
    inProcess10kMs: inProcess.ms,
    ipc10kMs,
    planE2eMs: plans[2].e2eMs,
    planPluginMs: plans[2].pluginMs,
    planFirstE2eMs: plans[0].e2eMs,
    planJsonE2eMs: jsonPlans[2].e2eMs,
    planJsonPluginMs: jsonPlans[2].pluginMs,
    streamMiBps: streamMiB / streamS,
    streamSecPerGiB: (streamS * 1024) / streamMiB,
    peakRssMiB,
    hashBytes: hash.bytes,
  };
}

const summary = (rows, key) => {
  const v = rows.map((r) => r[key]).sort((a, b) => a - b);
  const med = v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
  const f = (x) => (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2));
  return `${f(med)} [${f(v[0])}..${f(v.at(-1))}]`;
};

await mkdir(new URL("../results/", import.meta.url), { recursive: true });
for (const variant of variants) {
  const streamMiB = Number(values["stream-mib"]);
  const colds = [];
  for (let i = 0; i < Number(values.cold); i++) colds.push(await cold(variant));
  const heavies = [];
  for (let i = 0; i < Number(values.runs); i++) heavies.push(await heavy(variant, streamMiB));
  const out = { variant, node: process.version, streamMiB, colds, heavies };
  await writeFile(
    new URL(`../results/${variant}.json`, import.meta.url),
    `${JSON.stringify(out, null, 2)}\n`,
  );
  const line = [
    ...["startMs", "loadMs", "idleRssMiB"].map((k) => `${k}=${summary(colds, k)}`),
    ...[
      "inProcess10kMs",
      "ipc10kMs",
      "planE2eMs",
      "planPluginMs",
      "planJsonE2eMs",
      "planJsonPluginMs",
      "streamMiBps",
      "streamSecPerGiB",
      "peakRssMiB",
    ].map((k) => `${k}=${summary(heavies, k)}`),
  ];
  console.log(`${variant}\n  ${line.join("\n  ")}`);
}
