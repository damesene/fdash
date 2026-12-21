// Parent side of the spike transport: starts a sandbox process and talks JSON lines plus frames.
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const SPIKE_DIR = fileURLToPath(new URL("..", import.meta.url));
const HOST = fileURLToPath(new URL("../host/plugin-host.mjs", import.meta.url));

export function startHost(variant, { sandbox = true } = {}) {
  const flags = sandbox ? ["--permission", `--allow-fs-read=${SPIKE_DIR}`] : [];
  const started = process.hrtime.bigint();
  const child = spawn(process.execPath, [...flags, HOST, variant], {
    stdio: ["pipe", "pipe", "inherit", "pipe"],
  });
  const waiting = new Map();
  let nextId = 1;
  let nextStream = 1;
  createInterface({ input: child.stdout }).on("line", (line) => {
    const msg = JSON.parse(line);
    const w = waiting.get(msg.id);
    waiting.delete(msg.id);
    if (w === undefined) return;
    if (msg.error !== undefined) w.reject(new Error(msg.error));
    else w.resolve(msg.result);
  });
  const exited = new Promise((res) => child.on("exit", (code, signal) => res({ code, signal })));
  const call = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      waiting.set(id, { resolve, reject });
      child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
    });
  const frames = child.stdio[3];
  const writeFrame = (id, payload) =>
    new Promise((resolve) => {
      const head = Buffer.alloc(8);
      head.writeUInt32BE(id, 0);
      head.writeUInt32BE(payload?.length ?? 0, 4);
      frames.write(head);
      const ok = payload === undefined ? frames.write(Buffer.alloc(0)) : frames.write(payload);
      if (ok) resolve();
      else frames.once("drain", resolve);
    });
  /** Streams `chunks` (an async iterable of Buffers) through the plugin's hash; resolves its reply. */
  async function hashStream(chunks) {
    const streamId = nextStream++;
    const reply = call("hashStream", { streamId });
    for await (const c of chunks) await writeFrame(streamId, c);
    await writeFrame(streamId, undefined);
    return reply;
  }
  async function peakRssKiB() {
    const status = await readFile(`/proc/${child.pid}/status`, "utf8");
    return Number(/VmHWM:\s+(\d+)/.exec(status)?.[1]);
  }
  async function stop() {
    child.stdin.end();
    const t = setTimeout(() => child.kill("SIGKILL"), 2000);
    await exited;
    clearTimeout(t);
  }
  return { child, started, call, hashStream, peakRssKiB, stop, exited };
}
