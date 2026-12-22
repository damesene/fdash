import { spawn } from "node:child_process";
import { watch } from "node:fs";
import { type SupervisedChild, Supervisor } from "./supervisor.ts";

/**
 * `node apps/server/src/dev/supervise.ts [--watch <dir>]... -- <command> [args...]`: runs the
 * server command and starts it again after a controlled restart (exit code 75). `pnpm dev`
 * watches the sources; the e2e web server does not.
 */
const args = process.argv.slice(2);
const separator = args.indexOf("--");
const [command, ...commandArgs] = separator < 0 ? [] : args.slice(separator + 1);
if (command === undefined) {
  process.stderr.write("usage: supervise.ts [--watch <dir>]... -- <command> [args...]\n");
  process.exit(64);
}
const watched = args
  .slice(0, separator)
  .flatMap((arg, index, all) => (all[index - 1] === "--watch" ? [arg] : []));

/** Source files whose change restarts the server; built output and dependencies are ignored. */
const SOURCE = /\.(?:ts|tsx|mts|mjs|js|json|yaml)$/;
const IGNORED = /(?:^|[\\/])(?:node_modules|dist|\.test-tmp)(?:[\\/]|$)|\.test\.tsx?$/;
const DEBOUNCE_MS = 300;

const supervisor = new Supervisor({
  start: (): SupervisedChild => {
    const child = spawn(command, commandArgs, { stdio: "inherit" });
    return {
      onExit: (listener) => child.once("exit", (code) => listener(code)),
      kill: () => child.kill("SIGTERM"),
    };
  },
  log: (message) => process.stdout.write(`[supervise] ${message}\n`),
  exit: (code) => process.exit(code),
  ...(watched.length === 0
    ? {}
    : {
        watch: (onChange: () => void) => {
          let timer: NodeJS.Timeout | undefined;
          for (const dir of watched) {
            watch(dir, { recursive: true }, (_event, file) => {
              if (file === null || !SOURCE.test(file) || IGNORED.test(file)) return;
              clearTimeout(timer);
              timer = setTimeout(onChange, DEBOUNCE_MS);
            });
          }
        },
      }),
});
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => supervisor.stop());
supervisor.start();
