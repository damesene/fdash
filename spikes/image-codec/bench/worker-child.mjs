// With --allow-worker: does a worker thread keep the process's permission model?
import { Worker } from "node:worker_threads";

const code = `
const { parentPort } = require("node:worker_threads");
const out = {};
try { require("node:fs").readFileSync("/etc/hostname"); out.read = "allowed"; } catch (e) { out.read = e.code; }
try { require("node:child_process").execFileSync("true"); out.spawn = "allowed"; } catch (e) { out.spawn = e.code; }
try { new (require("node:worker_threads").Worker)("0", { eval: true }).terminate(); out.nestedWorker = "allowed"; } catch (e) { out.nestedWorker = e.code; }
out.permission = typeof process.permission?.has === "function" ? process.permission.has("fs.read", "/etc/hostname") : "n/a";
parentPort.postMessage(out);`;
for (const execArgv of [undefined, []]) {
  const worker = new Worker(code, { eval: true, ...(execArgv ? { execArgv } : {}) });
  const result = await new Promise((done, fail) => {
    worker.once("message", done);
    worker.once("error", fail);
  });
  console.log(JSON.stringify({ execArgv: execArgv ?? "inherited", ...result }));
  await worker.terminate();
}
