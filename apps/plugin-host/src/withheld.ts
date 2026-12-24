import { syncBuiltinESMExports } from "node:module";
import os, { constants } from "node:os";
import v8 from "node:v8";

/**
 * What Node's permission model leaves to every process and a plugin must not have, with what a plugin is told.
 * Whatever is not in this Node (`_linkedBinding` may go one day) is refused all the same.
 */
const WITHHELD: readonly (readonly [object: object, name: string, refusal: string])[] = [
  // Any process of the same user can be signalled, or told to open its debugger.
  ...["kill", "_kill", "_debugProcess"].map(
    (name) =>
      [
        process,
        name,
        `A plugin must not signal processes: process.${name} is not available. To end the plugin's own process call process.exit.`,
      ] as const,
  ),
  // The same for the priority of any process.
  [os, "setPriority", "A plugin must not change priorities: os.setPriority is not available."],
  // V8 writes files of its own (`--trace-turbo-path`), and some flags switch its safety off.
  [v8, "setFlagsFromString", "A plugin must not change V8: v8.setFlagsFromString is not available."],
  // Electron links its own native modules here, which start programs and move files, and asks for no right.
  [process, "_linkedBinding", "A plugin must not load native code: process._linkedBinding is not available."],
  [process, "binding", "A plugin must not load native code: process.binding is not available."],
];

/** As `process.kill`, but it calls nothing that could be replaced; undocumented, so it has no type. */
type InternalKill = (pid: number, signal: number) => number | undefined;

/**
 * Takes from the code that runs in this process what {@link WITHHELD} lists, and answers the one thing of it
 * the host needs: ending this process with SIGKILL. Call it before a plugin is loaded.
 *
 * This is hardening inside one JavaScript realm, no security boundary (docs/plugins.md, "What a plugin's
 * process can do").
 */
export function withhold(): () => void {
  const kill = (process as unknown as { _kill: InternalKill })._kill;
  // Read now: a plugin can change `process.pid`.
  const { pid } = process;
  const { SIGKILL } = constants.signals;
  for (const [object, name, refusal] of WITHHELD) {
    fix(object, name, {
      value: () => {
        // The code of Node's own refusals, so a plugin meets one kind of error.
        throw Object.assign(new Error(refusal), { code: "ERR_ACCESS_DENIED" });
      },
      writable: false,
    });
  }
  // Electron's `fs` opens `.asar` archives by itself, past the permission model, unless this says no.
  // Its own code sets this for a moment, so that must not throw.
  fix(process, "noAsar", { get: () => true, set: () => undefined });
  // The named exports of the built-in modules are copies.
  syncBuiltinESMExports();
  return () => {
    kill(pid, SIGKILL);
  };
}

/** Defines a property for good. */
function fix(object: object, name: string, property: PropertyDescriptor): void {
  Object.defineProperty(object, name, { ...property, enumerable: true, configurable: false });
}
