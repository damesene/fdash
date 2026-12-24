import { spawn } from "node:child_process";
import { constants } from "node:os";

/**
 * `node leash.ts <command> [args...]`, started with an IPC channel: runs the command and ends it when the
 * parent says so or is gone. Nobody can tell a process that its parent was killed, but the channel closes
 * then, so nothing is left behind whatever happens to the parent. Exits with the command's code.
 */
const GRACE_MS = 5_000;
/** Reaches the command too, which ends by itself: a key pressed in the terminal goes to every process in it. */
const FROM_TERMINAL = ["SIGINT", "SIGHUP", "SIGBREAK"] as const;

const [command, ...args] = process.argv.slice(2);
if (command === undefined || process.send === undefined) {
  process.stderr.write("leash.ts is started by the supervisor\n");
  process.exit(64);
}
const child = spawn(command, args, { stdio: "inherit" });

/** Asks it to end and kills it after a while. Windows has no such request, only the key and the end at once. */
function end(graceMs: number): void {
  if (process.platform !== "win32") child.kill("SIGTERM");
  setTimeout(() => child.kill("SIGKILL"), graceMs);
}

child.once("error", (error) => {
  process.stderr.write(`${command}: ${error.message}\n`);
  process.exit(127);
});
child.once("exit", (code, signal) =>
  process.exit(code ?? 128 + (signal === null ? 0 : constants.signals[signal])),
);
/** The parent says whether the command got a key from the terminal, so that it needs time to end. */
process.on("message", ({ fromTerminal }: { readonly fromTerminal: boolean }) =>
  end(process.platform === "win32" && !fromTerminal ? 0 : GRACE_MS),
);
process.once("disconnect", () => end(process.platform === "win32" ? 0 : GRACE_MS));
process.once("SIGTERM", () => end(GRACE_MS));
for (const signal of FROM_TERMINAL) process.on(signal, () => undefined);
