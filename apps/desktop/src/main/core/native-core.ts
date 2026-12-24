import { type ChildProcess, spawn } from "node:child_process";
import { constants } from "node:os";
import type { Readable, Writable } from "node:stream";
import { electronChannel } from "../../shared/channel-port.ts";
import { CoreLink } from "../../shared/core-link/core-link.ts";
import { LinkRelay } from "./link-relay.ts";
import type { PluginNode } from "./plugin-node.ts";
import type { LaunchCore } from "./running-core.ts";
import { spawnRetryingBusy } from "./spawn-retry.ts";

export interface NativeCoreOptions {
  /** `fdash-server`. */
  readonly executable: string;
  /** The home folder, the root of a first `fdash.yaml`. */
  readonly homeDir: string;
  /** What runs plugin processes. */
  readonly node: PluginNode;
  /** This process's environment, of which the core gets only {@link CORE_VARIABLES}. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The core broke the protocol of the link, which ends it. */
  readonly onProblem: (problem: string) => void;
}

/**
 * What the core may see of the environment: the log level, and what the system's own libraries need. Windows has
 * no case in these names, and neither has Node's `process.env` there.
 */
const CORE_VARIABLES = [
  "FDASH_LOG_LEVEL",
  "RUST_BACKTRACE",
  "SystemRoot",
  "SystemDrive",
  "windir",
  "COMPUTERNAME",
  "TEMP",
  "TMP",
  "TMPDIR",
  "TZ",
];

/**
 * A native core (`fdash-server desktop`, ADR-0041) as a child process on the framed link, with the relay in
 * this process. To move the relay elsewhere (option A2) this function is the one to change.
 */
export function nativeCoreLauncher(options: NativeCoreOptions): LaunchCore {
  return ({ appDir, stateDir, version }, events) => {
    const { executable, homeDir, node } = options;
    const child = spawnRetryingBusy(() =>
      spawn(executable, ["desktop"], {
        // Messages on 3 (Node's IPC channel), bytes on 4 and 5, as `ForkProcessLauncher` does.
        stdio: ["ignore", "pipe", "pipe", "ipc", "pipe", "pipe"],
        env: coreEnvironment(options.env, node),
        windowsHide: true,
      }),
    );
    child.once("error", (error) => {
      // A child that did not start has no exit event.
      if (child.pid !== undefined) return;
      events.onStatus({ type: "failed", message: `${executable} cannot be started: ${error.message}` });
      events.onExit(1);
    });
    child.once("exit", (code, signal) =>
      events.onExit(code ?? (signal === null ? 1 : 128 + constants.signals[signal])),
    );
    const link = new CoreLink(linkEnds(child), {
      onReport: (report) => (report.type === "scheme.head" ? relay.answer(report) : events.onStatus(report)),
      onClosed: (problem) => {
        relay.close();
        if (problem !== undefined) options.onProblem(problem);
      },
    });
    const relay = new LinkRelay(link);
    link.send({ type: "start", stateDir, appDir, homeDir, node: node.executable, version });
    return {
      stdout: child.stdout,
      stderr: child.stderr,
      openWindow: (windowId, port) => relay.openWindow(windowId, electronChannel(port)),
      fetch: (request) => relay.fetch(request),
      shutdown: () => link.send({ type: "shutdown" }),
      kill: () => void child.kill("SIGKILL"),
    };
  };
}

function linkEnds(child: ChildProcess): ConstructorParameters<typeof CoreLink>[0] {
  // Node types only the first five.
  const stdio: readonly unknown[] = child.stdio;
  return {
    // The callback takes the error of a channel that closes meanwhile; the link hears of it by itself.
    send: (message) => void (child.connected && child.send(message, () => undefined)),
    onMessage: (listener) => child.on("message", listener),
    onDisconnect: (listener) => child.on("disconnect", listener),
    disconnect: () => {
      if (child.connected) child.disconnect();
    },
    bytesOut: stdio[4] as Writable,
    bytesIn: stdio[5] as Readable,
  };
}

function coreEnvironment(env: NativeCoreOptions["env"], { libraries }: PluginNode): Record<string, string> {
  const given = CORE_VARIABLES.map((name) => [name, env[name]] as const);
  const known = given.filter((entry): entry is [string, string] => entry[1] !== undefined);
  // The core hands it on to the plugin processes; the user's own is not theirs.
  return { ...Object.fromEntries(known), ...(libraries === undefined ? {} : { LD_LIBRARY_PATH: libraries }) };
}
