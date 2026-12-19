/**
 * Entry point of a plugin host process (M5). M0 skeleton: it is started by the server with an IPC
 * channel and the Node permission model, and exits when the server disconnects. The JSON-RPC
 * protocol (`@fdash/contracts` plugins/rpc) is implemented in M5; until then it sends nothing.
 */

if (process.send === undefined) {
  console.error("fdash plugin host must be started by the fdash server (no IPC channel)");
  process.exit(64);
}

process.once("disconnect", () => process.exit(0));
