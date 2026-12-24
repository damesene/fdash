import {
  connectToParent,
  FetchHttpClient,
  ForkProcessLauncher,
  LocalRootRegistry,
  synchronousFsFor,
  WORKER_JOB_ARG,
} from "@fdash-app/adapters-node";
import { WorkerRuntime } from "@fdash-app/job-runtime";
import { Sandboxes } from "./sandboxes.ts";

/**
 * Entry point of a job worker process, started by the server's WorkerPool. It reaches the
 * supervisor only through the `MessageTransport` from `connectToParent` and exits when the link
 * disconnects, so a worker never outlives its server.
 */

/** How long a finished worker waits for its last messages to be written before it exits anyway. */
const EXIT_GRACE_MS = 2_000;

const transport = connectToParent();
if (transport === undefined) {
  console.error("fdash worker must be started by the fdash server (no IPC channel)");
  process.exit(64);
}

const jobId = process.argv.find((arg) => arg.startsWith(WORKER_JOB_ARG))?.slice(WORKER_JOB_ARG.length);
const sandboxes = new Sandboxes(new ForkProcessLauncher(), jobId ?? "");
// Also when the worker crashes.
process.on("exit", () => sandboxes.end());

new WorkerRuntime({
  channel: transport,
  // The result must reach the supervisor: close the link (it flushes pending messages) and let the
  // process end on its own; the timer only ends a process something else keeps alive.
  exit: (code) => {
    process.exitCode = code;
    transport.close();
    setTimeout(() => process.exit(code), EXIT_GRACE_MS).unref();
  },
  timers: {
    setInterval: (callback, ms) => setInterval(callback, ms),
    clearInterval: (handle) => clearInterval(handle as NodeJS.Timeout),
    now: () => Date.now(),
  },
  // Plugin tasks run their plugin in a sandbox process in this worker's process group (ADR-0024).
  spawn: (spec) => sandboxes.spawn(spec),
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
  // Plugin tasks' `http.fetch` (brief 8.8): the worker makes the request, the sandbox has no network.
  http: new FetchHttpClient(),
  // Capabilities were probed by the server; the worker uses them as they are.
  roots: (roots, files) =>
    new LocalRootRegistry(
      roots.map((root) => ({
        id: root.id,
        path: root.provider.osPath,
        writable: root.capabilities.writable,
      })),
      process.platform,
      new Map(roots.map((root) => [root.id, root.capabilities])),
      files.synchronous ? synchronousFsFor(files.onSlow) : undefined,
    ),
}).start();
