import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { ServerStart } from "./repository-core.ts";
import type { SupervisedChild } from "./supervisor.ts";

const LEASH = fileURLToPath(new URL("./leash.ts", import.meta.url));

/** Starts the server so that it ends with this process, however this one ends (`leash.ts`). */
export function startLeashed({ command, env }: ServerStart): SupervisedChild {
  const child = fork(LEASH, command, {
    stdio: "inherit",
    execArgv: [],
    env: { ...process.env, ...env },
  });
  return {
    onExit: (listener) => child.once("exit", (code) => listener(code)),
    stop: (fromTerminal) => {
      if (child.connected) child.send({ fromTerminal });
    },
  };
}
