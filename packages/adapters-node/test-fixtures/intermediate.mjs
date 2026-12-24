// Probe fixture: a stand-in for the server. Forks a detached worker exactly like ForkProcessLauncher
// and reports the worker's pid, then idles until it is killed (or for at most 15 s).
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";

setTimeout(() => process.exit(3), 15_000).unref();

const worker = fork(
  fileURLToPath(new URL("../../../rust/crates/adapters/tests/fixtures/echo-child.mjs", import.meta.url)),
  [],
  {
    detached: true,
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  },
);
worker.on("message", (message) => {
  if (message.type === "ready") process.send({ type: "worker", pid: message.pid });
});
// Keep the event loop alive until killed (or the safety timer fires).
setInterval(() => undefined, 1000);
