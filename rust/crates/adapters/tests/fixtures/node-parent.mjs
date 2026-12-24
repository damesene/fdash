// The Node core's launcher starts the program given as argument and uses every part of the link.
// Prints what it saw as JSON (../link/node_parent.rs).
import { ForkProcessLauncher } from "../../../../../packages/adapters-node/dist/process/fork-process-launcher.js";

const CHUNK = 1 << 20;
const SEGMENT = 1 << 16;
const patternAt = (offset) => Math.floor(offset / SEGMENT) % 251;
const [, , program, bytes] = process.argv;
const size = Number(bytes);

const child = new ForkProcessLauncher().spawn({ entry: program });
setTimeout(() => child.kill("SIGKILL"), 30_000).unref();
const seen = {};
const waiting = new Map();
const message = (type) => new Promise((resolve) => waiting.set(type, resolve));
let reports = 0;
child.onMessage((received) => {
  if (received.type === "report") reports += 1;
  waiting.get(received.type)?.(received);
});
const exit = new Promise((resolve) =>
  child.onExit((code, signal) => resolve({ code, signal, reports, last: seen.last })),
);

await message("ready");
const text = "ž \ud800 \u2028 😀";
const echo = message("echo");
child.send({ text, list: [1.5, -0, 1e21, null] });
seen.echo = (await echo).message;

const received = message("received");
const outgoing = child.openStream();
for (let offset = 0; offset < size; offset += CHUNK) {
  const chunk = Buffer.alloc(CHUNK);
  for (let at = 0; at < CHUNK; at += SEGMENT) chunk.fill(patternAt(offset + at), at, at + SEGMENT);
  await outgoing.write(chunk);
}
await outgoing.end();
seen.received = await received;

const incoming = new Promise((resolve) => child.onStream(resolve));
child.send({ type: "send", bytes: size });
let count = 0;
let intact = true;
for await (const chunk of await incoming) {
  intact &&= chunk[0] === patternAt(count) && chunk.at(-1) === patternAt(count + chunk.length - 1);
  count += chunk.length;
}
seen.sent = { bytes: count, intact };

waiting.set("last", (last) => {
  seen.last = last;
});
child.send({ type: "finish" });
// Busy while the child reports and ends: its messages still have to come before its end.
setImmediate(() => {
  const until = performance.now() + 300;
  while (performance.now() < until);
});
seen.exit = await exit;
process.stdout.write(JSON.stringify(seen));
