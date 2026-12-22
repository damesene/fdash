// What the sandbox flags deny: reading outside the allowed folders, writing, threads, processes.
import { Worker } from "node:worker_threads";

const results = {};
async function attempt(name, fn) {
  try {
    await fn();
    results[name] = "allowed";
  } catch (error) {
    results[name] = error.code ?? error.message;
  }
}
const fs = await import("node:fs/promises");
const cp = await import("node:child_process");
await attempt("read /etc/hostname", () => fs.readFile("/etc/hostname"));
await attempt("write into the plugin folder", () =>
  fs.writeFile(new URL("../results/x", import.meta.url), "x"),
);
await attempt("worker thread", () => new Worker("0", { eval: true }).terminate());
await attempt("child process", () => cp.execFileSync("true"));
await attempt(
  "WebAssembly threads memory",
  () => new WebAssembly.Memory({ initial: 1, maximum: 2, shared: true }),
);
console.log(JSON.stringify(results));
