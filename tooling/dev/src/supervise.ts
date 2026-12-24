import { startLeashed } from "./leashed.ts";
import { onStopSignals } from "./stop-signals.ts";
import { Supervisor } from "./supervisor.ts";

/**
 * `node tooling/dev/src/supervise.ts <command> [args...]`: runs a server for the end-to-end tests and starts it
 * again after a controlled restart (exit code 75).
 */
const [command, ...args] = process.argv.slice(2);
if (command === undefined) {
  process.stderr.write("usage: supervise.ts <command> [args...]\n");
  process.exit(64);
}
const supervisor = new Supervisor({
  start: () => startLeashed({ command: [command, ...args], env: {} }),
  log: (message) => process.stdout.write(`[supervise] ${message}\n`),
  exit: (code) => process.exit(code),
});
onStopSignals((fromTerminal) => supervisor.stop(fromTerminal));
await supervisor.start();
