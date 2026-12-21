// Spike plugin sandbox process. Started by bench/bench.mjs as
//   node --permission --allow-fs-read=<spike dir> host/plugin-host.mjs <variant>
// JSON lines on stdin/stdout carry requests and responses (like MessageTransport.send); fd 3 carries
// binary frames [u32 streamId][u32 length][bytes], big endian, length 0 ends a stream (ADR-0014).
import { createReadStream } from "node:fs";
import { performance } from "node:perf_hooks";
import { createInterface } from "node:readline";
import { loadPlugin } from "./load-plugin.mjs";
import { runProbes } from "./probes.mjs";

const variant = process.argv[2] ?? "js-native";
const t0 = performance.now();
const plugin = await loadPlugin(variant);
const loadMs = performance.now() - t0;

const send = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);
const streams = new Map(); // streamId -> { handle, reqId, started, bytes }

function onFrame(streamId, payload) {
  const s = streams.get(streamId);
  if (s === undefined) return;
  if (payload === undefined) {
    const hex = plugin.hashFinish(s.handle);
    streams.delete(streamId);
    send({ id: s.reqId, result: { hex, bytes: s.bytes, ms: performance.now() - s.started } });
    return;
  }
  s.bytes += payload.length;
  plugin.hashUpdate(s.handle, payload);
}

// Frame reader without copying payloads more than once.
const pending = [];
let pendingLen = 0;
function take(n) {
  const out = Buffer.allocUnsafe(n);
  let off = 0;
  while (off < n) {
    const head = pending[0];
    const need = n - off;
    if (head.length <= need) {
      head.copy(out, off);
      off += head.length;
      pending.shift();
    } else {
      head.copy(out, off, 0, need);
      pending[0] = head.subarray(need);
      off += need;
    }
  }
  pendingLen -= n;
  return out;
}
createReadStream(null, { fd: 3, highWaterMark: 1 << 20 }).on("data", (chunk) => {
  pending.push(chunk);
  pendingLen += chunk.length;
  for (;;) {
    if (pendingLen < 8) return;
    const head = pending[0].length >= 8 ? pending[0] : take(8);
    if (head !== pending[0]) {
      pending.unshift(head);
      pendingLen += 8;
    }
    const id = head.readUInt32BE(0);
    const len = head.readUInt32BE(4);
    if (pendingLen < 8 + len) return;
    take(8);
    onFrame(id, len === 0 ? undefined : take(len));
  }
});

const methods = {
  ping: ({ n }) => plugin.ping(n),
  pingLoop: ({ count }) => {
    const start = performance.now();
    let x = 0;
    for (let i = 0; i < count; i++) x = plugin.ping(x);
    return { ms: performance.now() - start, last: x };
  },
  imageInfo: ({ headerBase64 }) => plugin.imageInfo(Buffer.from(headerBase64, "base64")) ?? null,
  plan: ({ entries }) => {
    const start = performance.now();
    const ops = plugin.plan(entries);
    return { ops, pluginMs: performance.now() - start };
  },
  planJson: ({ entries }) => {
    // The host receives the JSON text from the transport and forwards it untouched.
    const start = performance.now();
    const ops = plugin.planJson(entries);
    return { ops, pluginMs: performance.now() - start };
  },
  memory: () => ({ ...process.memoryUsage(), loadMs }),
  probes: (params) => runProbes(params),
  spin: () => {
    for (;;) {
      // A runaway plugin call: only killing the process stops it.
    }
  },
};

createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY })
  .on("line", async (line) => {
    const { id, method, params } = JSON.parse(line);
    if (method === "hashStream") {
      streams.set(params.streamId, {
        handle: plugin.hashBegin(),
        reqId: id,
        started: performance.now(),
        bytes: 0,
      });
      return;
    }
    try {
      send({ id, result: await methods[method](params) });
    } catch (e) {
      send({ id, error: String(e) });
    }
  })
  .on("close", () => process.exit(0));
