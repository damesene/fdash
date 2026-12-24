import { syncBuiltinESMExports } from "node:module";
import { constants } from "node:os";

/** What of `process` signals any process of the same user: Node's permission model covers none of it. */
const SIGNALLING = ["kill", "_kill", "_debugProcess"] as const;

/** As `process.kill`, but it calls nothing that could be replaced; undocumented, so it has no type. */
type InternalKill = (pid: number, signal: number) => number | undefined;

/**
 * Takes from the code that runs in this process every way to signal another one, and answers the one the host
 * needs: ending this process with SIGKILL. Call it before a plugin is loaded.
 *
 * This is hardening inside one JavaScript realm, no security boundary (docs/plugins.md, "What a plugin's
 * process can do").
 */
export function takeSignals(): () => void {
  const kill = (process as unknown as { _kill: InternalKill })._kill;
  // Read now: a plugin can change `process.pid`.
  const { pid } = process;
  const { SIGKILL } = constants.signals;
  for (const name of SIGNALLING) {
    Object.defineProperty(process, name, {
      value: () => {
        throw refusal(name);
      },
      enumerable: true,
      writable: false,
      configurable: false,
    });
  }
  // The named exports of `node:process` are copies.
  syncBuiltinESMExports();
  return () => {
    kill(pid, SIGKILL);
  };
}

/** Has the code of Node's own refusals, so a plugin meets one kind of error. */
function refusal(name: string): Error {
  const message = `A plugin must not signal processes: process.${name} is not available. To end the plugin's own process call process.exit.`;
  return Object.assign(new Error(message), { code: "ERR_ACCESS_DENIED" });
}
