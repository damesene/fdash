import { connectToParent } from "@fdash/adapters-node";
import { WorkerRuntime } from "@fdash/job-runtime";

/**
 * Entry point of a job worker process, started by the server's WorkerPool. It reaches the
 * supervisor only through the `MessageTransport` from `connectToParent` and exits when the link
 * disconnects, so a worker never outlives its server.
 */

const transport = connectToParent();
if (transport === undefined) {
  console.error("fdash worker must be started by the fdash server (no IPC channel)");
  process.exit(64);
}

new WorkerRuntime(transport, (code) => process.exit(code), {
  setInterval: (callback, ms) => setInterval(callback, ms),
  clearInterval: (handle) => clearInterval(handle as NodeJS.Timeout),
  now: () => Date.now(),
}).start();
