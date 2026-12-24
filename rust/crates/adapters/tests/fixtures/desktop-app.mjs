// The desktop app's end of the link with a Rust core, without Electron. Starts the program given as argument
// (../../examples/desktop_peer.rs) and prints what it saw as JSON (../link/desktop_app.rs).
import { spawn } from "node:child_process";
import { CoreLink } from "../../../../../apps/desktop/dist/shared/core-link/core-link.js";

const child = spawn(process.argv[2], [], {
  stdio: ["pipe", "pipe", "inherit"],
});
setTimeout(() => child.kill("SIGKILL"), 30_000).unref();
const exit = new Promise((resolve) => child.on("exit", (code, signal) => resolve({ code, signal })));
const seen = { closed: [] };
let hasClosed;
const closed = new Promise((resolve) => {
  hasClosed = resolve;
});
const heads = new Map();
let ready;
const link = new CoreLink(
  { output: child.stdin, input: child.stdout },
  {
    onReport: (report) =>
      report.type === "scheme.head" ? heads.get(report.id)(link.claimStream(report.body)) : ready(report),
    onClosed: (problem) => {
      seen.closed.push(problem ?? null);
      hasClosed();
    },
  },
);
let nextRequest = 1;
const request = (body) => {
  const id = nextRequest++;
  const answer = new Promise((resolve) => heads.set(id, resolve));
  link.send({ type: "scheme.request", id, method: "GET", url: "fdash://app/", headers: [], ...body });
  return answer;
};

const started = new Promise((resolve) => {
  ready = resolve;
});
link.send({ type: "start", stateDir: "s", appDir: "a", homeDir: "h", node: "n", version: "1.2.3" });
seen.ready = (await started).version;

// Nine downloads nobody reads: more than the pipe of another link would hold.
const stopped = [];
for (let n = 0; n < 9; n += 1) stopped.push(await request());

const texts = [];
await new Promise((resolve) => {
  link.openWindow("1", (text) => texts.push(text) === 2 && resolve());
  link.sendWindowText("1", "question");
});
const [long, short] = texts;
seen.texts = [{ length: long.length, intact: long === "ž€😀".repeat(long.length / 4) }, short];

const upload = link.openStream();
const uploaded = request({ body: upload.id });
for (let n = 0; n < 24; n += 1) await upload.write(new Uint8Array(1 << 20));
upload.end();
seen.uploaded = await new Response(await uploaded).text();

const [first, ...others] = stopped;
await Promise.all(others.map((stream) => stream.cancel()));
seen.downloaded = (await new Response(first).arrayBuffer()).byteLength;

link.send({ type: "shutdown" });
seen.exit = await exit;
// Node may report the end of the process before the end of its output.
await closed;
process.stdout.write(JSON.stringify(seen));
