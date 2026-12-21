import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { connectToParent } from "@fdash/adapters-node";
import { parsePluginHostArgs } from "@fdash/contracts";
import { HostSession } from "./host-session.ts";

/**
 * Entry point of a plugin host process (brief 8.1, ADR-0003): started by the server's plugin host
 * pool under the Node permission model with read access to this code and the plugin's folder only.
 * It reaches the server only through the `MessageTransport` from `connectToParent` and exits when
 * the link disconnects, so a host never outlives its server.
 */

/**
 * Ends the host at once. A normal `process.exit` can hang here: the binary pipe from the server is
 * read through a file stream (the only kind the permission model allows without network access),
 * and exiting waits for its pending blocking read. So the host, and plugin code calling
 * `process.exit` or throwing past its handlers, ends with SIGKILL; the server sees an exit by
 * signal and tells a requested stop from a crash itself.
 */
function endNow(): never {
  process.kill(process.pid, "SIGKILL");
  throw new Error("unreachable: the host was killed");
}

process.exit = endNow;
process.on("uncaughtException", (error) => {
  console.error(
    `fdash plugin host: uncaught error: ${error instanceof Error ? error.message : String(error)}`,
  );
  endNow();
});
process.on("unhandledRejection", (reason) => {
  console.error(
    `fdash plugin host: unhandled rejection: ${reason instanceof Error ? reason.message : String(reason)}`,
  );
  endNow();
});

const transport = connectToParent();
if (transport === undefined) {
  console.error("fdash plugin host must be started by the fdash server (no IPC channel)");
  endNow();
}
const args = parsePluginHostArgs(process.argv.slice(2));
if (args === undefined) {
  console.error("fdash plugin host: missing --fdash-plugin, --plugin-dir or --plugin-entry");
  endNow();
}
transport.onDisconnect(() => endNow());

new HostSession({
  transport,
  pluginId: args.pluginId,
  load: async () => {
    const module = (await import(pathToFileURL(join(args.location, ...args.entry.split("/"))).href)) as {
      default?: unknown;
    };
    return module.default;
  },
  exit: () => endNow(),
});
