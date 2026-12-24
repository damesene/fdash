import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { connectToParent } from "@fdash-app/adapters-node";
import { parsePluginHostArgs } from "@fdash-app/contracts";
import { nodeTooOld } from "./node-version.ts";
import { PluginProcess } from "./plugin-process.ts";
import { loadWasmPlugin } from "./wasm/wasm-plugin.ts";
import { withhold } from "./withheld.ts";

/**
 * Entry point of a plugin process (brief 8.1, ADR-0003, ADR-0013): a plugin host started by the
 * server's plugin host pool, or a plugin sandbox started by a job worker. Both run under the Node
 * permission model with read access to this code and the plugin's folder only, reach their parent
 * only through the `MessageTransport` from `connectToParent` and exit when the link disconnects, so
 * a plugin process never outlives its parent.
 */

const killThisProcess = withhold();

/**
 * Ends the process at once. A normal `process.exit` can hang here: the binary pipe from the parent
 * is read through a file stream (the only kind the permission model allows without network access),
 * and exiting waits for its pending blocking read. So the process, and plugin code calling
 * `process.exit` or throwing past its handlers, ends with SIGKILL; the parent sees an exit by
 * signal and tells a requested stop from a crash itself.
 */
function endNow(): never {
  killThisProcess();
  throw new Error("unreachable: the plugin process was killed");
}

process.exit = endNow;
process.on("uncaughtException", (error) => {
  console.error(
    `fdash plugin process: uncaught error: ${error instanceof Error ? error.message : String(error)}`,
  );
  endNow();
});
process.on("unhandledRejection", (reason) => {
  console.error(
    `fdash plugin process: unhandled rejection: ${reason instanceof Error ? reason.message : String(reason)}`,
  );
  endNow();
});

const transport = connectToParent();
if (transport === undefined) {
  console.error("fdash plugin process must be started by fdash (no IPC channel)");
  endNow();
}
const args = parsePluginHostArgs(process.argv.slice(2));
if (args === undefined) {
  console.error("fdash plugin process: missing --fdash-plugin, --plugin-dir or --plugin-entry");
  endNow();
}
transport.onDisconnect(() => endNow());

new PluginProcess({
  link: transport,
  pluginId: args.pluginId,
  load: async () => {
    const tooOld = nodeTooOld(process.versions.node);
    if (tooOld !== undefined) throw new Error(tooOld);
    const file = join(args.location, ...args.entry.split("/"));
    // The core accepts a `.wasm` entry only with `runtime: "wasm"` (checkManifest), so the
    // extension tells the runtimes apart.
    if (args.entry.endsWith(".wasm")) {
      return loadWasmPlugin(await readFile(file), {
        onTrap: (error) => {
          console.error(`fdash plugin process: the WebAssembly plugin trapped: ${error.message}`);
          endNow();
        },
      });
    }
    const module = (await import(pathToFileURL(file).href)) as { default?: unknown };
    return module.default;
  },
  exit: () => endNow(),
  timers: {
    setTimeout: (callback, ms) => setTimeout(callback, ms),
    clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
  },
});
