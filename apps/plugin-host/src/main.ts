import { connectToParent } from "@fdash/adapters-node";

/**
 * Entry point of a plugin host process (M5). M0 skeleton: it is started by the server with the
 * Node permission model, reaches it only through the `MessageTransport` from `connectToParent`,
 * and exits when the link disconnects. The JSON-RPC protocol (`@fdash/contracts` plugins/rpc) is
 * implemented in M5; until then it sends nothing.
 */

const transport = connectToParent();
if (transport === undefined) {
  console.error("fdash plugin host must be started by the fdash server (no IPC channel)");
  process.exit(64);
}
transport.onDisconnect(() => process.exit(0));
