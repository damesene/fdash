import { type ChildProcess, fork } from "node:child_process";
import type {
  ExitListener,
  ManagedProcess,
  ProcessLauncher,
  ProcessPermissions,
  ProcessSpec,
} from "@fdash/application";

/**
 * Launches Node.js children with `child_process.fork`: an IPC channel, JSON serialisation and, on
 * POSIX, a new process group (`detached`) so the whole group can be signalled with `kill(-pid)`.
 * Children are not tied to the parent's lifetime by the OS; they must exit when the IPC channel
 * disconnects (see the worker entry point).
 */
export class ForkProcessLauncher implements ProcessLauncher {
  readonly #platform: NodeJS.Platform;

  constructor(platform: NodeJS.Platform = process.platform) {
    this.#platform = platform;
  }

  spawn(spec: ProcessSpec): ManagedProcess {
    const ownGroup = this.#platform !== "win32";
    const child = fork(spec.entry, [...(spec.args ?? [])], {
      detached: ownGroup,
      execArgv: [...(spec.runtimeArgs ?? []), ...permissionArgs(spec.permissions)],
      env: { ...(spec.env ?? {}) },
      serialization: "json",
      stdio: ["ignore", "inherit", "inherit", "ipc"],
    });
    return new ForkedProcess(child, ownGroup);
  }
}

export function permissionArgs(permissions: ProcessPermissions | undefined): string[] {
  if (permissions === undefined) {
    return [];
  }
  return [
    "--permission",
    ...permissions.fsRead.map((location) => `--allow-fs-read=${location}`),
    ...permissions.fsWrite.map((location) => `--allow-fs-write=${location}`),
    ...(permissions.allowNetwork ? ["--allow-net"] : []),
    ...(permissions.allowChildProcess ? ["--allow-child-process"] : []),
    ...(permissions.allowWorkers ? ["--allow-worker"] : []),
  ];
}

class ForkedProcess implements ManagedProcess {
  readonly #child: ChildProcess;
  readonly #ownGroup: boolean;
  readonly #exitListeners: ExitListener[] = [];
  #exit: { code: number | null; signal: string | null } | undefined;

  constructor(child: ChildProcess, ownGroup: boolean) {
    this.#child = child;
    this.#ownGroup = ownGroup;
    child.once("exit", (code, signal) => this.#finish(code, signal));
    // A spawn failure emits "error" and possibly no "exit".
    child.once("error", () => {
      if (child.pid === undefined) this.#finish(null, null);
    });
  }

  get pid(): number | undefined {
    return this.#child.pid;
  }

  send(message: unknown): boolean {
    if (!this.#child.connected) {
      return false;
    }
    return this.#child.send(message as object, (error) => {
      // Delivery failures surface as a disconnect or exit; nothing to do per message.
      void error;
    });
  }

  onMessage(listener: (message: unknown) => void): void {
    this.#child.on("message", (message: unknown) => listener(message));
  }

  onExit(listener: ExitListener): void {
    if (this.#exit !== undefined) {
      listener(this.#exit.code, this.#exit.signal);
      return;
    }
    this.#exitListeners.push(listener);
  }

  kill(signal: "SIGTERM" | "SIGKILL"): void {
    const pid = this.#child.pid;
    if (pid === undefined || this.#exit !== undefined) {
      return;
    }
    try {
      if (this.#ownGroup) {
        process.kill(-pid, signal);
      } else {
        this.#child.kill(signal);
      }
    } catch (error) {
      // ESRCH: the group is already gone, which is the desired state.
      if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) {
        throw error;
      }
    }
  }

  disconnect(): void {
    if (this.#child.connected) {
      this.#child.disconnect();
    }
  }

  #finish(code: number | null, signal: string | null): void {
    if (this.#exit !== undefined) {
      return;
    }
    this.#exit = { code, signal };
    for (const listener of this.#exitListeners.splice(0)) {
      listener(code, signal);
    }
  }
}
