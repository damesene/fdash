import { join } from "node:path";
import {
  type CoreControlMessage,
  type CoreStatusMessage,
  CoreStatusMessageSchema,
} from "@fdash-app/contracts";
import { MessageChannelMain, utilityProcess } from "electron";
import { electronChannel } from "../../shared/channel-port.ts";
import type { LaunchCore } from "./running-core.ts";
import { schemeFetch } from "./scheme-client.ts";

/**
 * The Node core in an Electron utility process (ADR-0006). Windows and requests reach it over ports of
 * their own, so the main process handles neither a route call nor an event.
 */
export const launchUtilityCore: LaunchCore = ({ appDir, stateDir, version }, events) => {
  const child = utilityProcess.fork(
    join(appDir, "apps", "desktop", "dist", "core", "core-main.js"),
    ["--app-dir", appDir, "--state-dir", stateDir, "--version", version],
    {
      serviceName: "fdash core",
      // Piped into the log file (a packaged app on Windows has no console to inherit).
      stdio: "pipe",
    },
  );
  child.on("message", (data: unknown) => {
    const status = parseStatus(data);
    if (status !== undefined) events.onStatus(status);
  });
  child.on("exit", events.onExit);
  const control = (message: CoreControlMessage, port?: Electron.MessagePortMain) =>
    child.postMessage(JSON.stringify(message), port === undefined ? [] : [port]);
  return {
    stdout: child.stdout,
    stderr: child.stderr,
    openWindow: (windowId, port) => control({ type: "window", windowId }, port as Electron.MessagePortMain),
    fetch: schemeFetch((request) => {
      const { port1, port2 } = new MessageChannelMain();
      control({ type: "scheme", request }, port1);
      return electronChannel(port2);
    }),
    shutdown: () => control({ type: "shutdown" }),
    kill: () => void child.kill(),
  };
};

function parseStatus(data: unknown): CoreStatusMessage | undefined {
  if (typeof data !== "string") return undefined;
  try {
    const parsed = CoreStatusMessageSchema.safeParse(JSON.parse(data));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}
