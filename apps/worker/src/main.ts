import { WorkerRuntime } from "@fdash/job-runtime";

/**
 * Entry point of a job worker process, forked by the server's WorkerPool with an IPC channel. Exits
 * when the channel disconnects, so a worker never outlives its server.
 */

if (process.send === undefined) {
  console.error("fdash worker must be started by the fdash server (no IPC channel)");
  process.exit(64);
}

new WorkerRuntime(
  {
    send: (message) => {
      process.send?.(message);
    },
    onMessage: (listener) => process.on("message", listener),
    onDisconnect: (listener) => process.once("disconnect", listener),
  },
  (code) => process.exit(code),
  {
    setInterval: (callback, ms) => setInterval(callback, ms),
    clearInterval: (handle) => clearInterval(handle as NodeJS.Timeout),
    now: () => Date.now(),
  },
).start();
