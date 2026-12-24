import { type ChildProcess, type CommonOptions, fork, type StdioOptions, spawn } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import type {
  ExitListener,
  IncomingBinaryStream,
  ManagedProcess,
  OutgoingBinaryStream,
  ProcessLauncher,
  ProcessPermissions,
  ProcessSpec,
} from "@fdash-app/application";
import { CHILD_BINARY_IN_FD, CHILD_BINARY_OUT_FD } from "./binary-fds.ts";
import { childEnvironment, parentEnvironment } from "./child-environment.ts";
import { StreamTransport } from "./stream-transport.ts";

/** Input ignored, output and errors shared, then the message channel and the two byte pipes. */
const STDIO: StdioOptions = ["ignore", "inherit", "inherit", "ipc", "pipe", "pipe"];
const NODE_MODULE = /\.[cm]?[jt]s$/;

/**
 * How long the link of an ended process may stay open without another message. Its last messages are
 * in the pipe already; only a process that inherited its end of the link could hold it open longer.
 */
const LAST_MESSAGES_TIMEOUT_MS = 2_000;

/**
 * Launches Node.js children with `child_process.fork` and connects them through a
 * {@link StreamTransport}: JSON messages over the IPC channel (`serialization: "json"`, never
 * handles) and raw binary streams over two extra pipes (fd 4 into the child, fd 5 out of it).
 * On POSIX the child gets a new process group (`detached`) so the whole group can be signalled with
 * `kill(-pid)`; Windows has no process groups to signal, so there `kill` ends the child alone (its
 * own children end when their link to it disconnects). Children are not tied to the parent's
 * lifetime by the OS; they must exit when the link disconnects (`connectToParent`). The child's
 * environment is the spec's (plus the OS variables Windows needs, {@link childEnvironment}).
 *
 * An entry that is not a JavaScript or TypeScript module is an executable that speaks the same link
 * (the worker of the Rust core, docs/progress/rust-plan.md section 5): it is started as it is, with
 * `runtimeArgs` before `args`.
 */
export class ForkProcessLauncher implements ProcessLauncher {
  readonly #platform: NodeJS.Platform;
  readonly #systemEnv: Readonly<Record<string, string | undefined>>;

  constructor(
    platform: NodeJS.Platform = process.platform,
    systemEnv: Readonly<Record<string, string | undefined>> = parentEnvironment(),
  ) {
    this.#platform = platform;
    this.#systemEnv = systemEnv;
  }

  spawn(spec: ProcessSpec): ManagedProcess {
    const ownGroup = this.#platform !== "win32" && spec.sameGroup !== true;
    const options = {
      detached: ownGroup,
      // Only Windows: a server without a console (a service, a scheduled task) would open a console
      // window for every child, and closing it would end the child. With a console, the children share it.
      windowsHide: true,
      env: childEnvironment(spec.env, this.#platform, this.#systemEnv),
    } satisfies CommonOptions & { detached: boolean };
    return new ForkedProcess(startChild(spec, options), ownGroup);
  }
}

function startChild(spec: ProcessSpec, options: CommonOptions & { detached: boolean }): ChildProcess {
  const args = [...(spec.args ?? [])];
  const runtimeArgs = [...(spec.runtimeArgs ?? [])];
  if (NODE_MODULE.test(spec.entry)) {
    const execArgv = [...runtimeArgs, ...permissionArgs(spec.permissions)];
    return fork(spec.entry, args, { ...options, execArgv, serialization: "json", stdio: STDIO });
  }
  if (spec.permissions !== undefined) throw new Error("Only a Node module runs under the permission model");
  return spawn(spec.entry, [...runtimeArgs, ...args], { ...options, serialization: "json", stdio: STDIO });
}

/**
 * What a process under the permission model does without, whatever its Node does about it: SQLite opens files
 * by itself (refused only since Node 26.15.1), and V8 writes some when its flags change.
 */
const WITHHELD_ARGS = ["--no-experimental-sqlite", "--freeze-flags-after-init"] as const;

export function permissionArgs(permissions: ProcessPermissions | undefined): string[] {
  if (permissions === undefined) {
    return [];
  }
  return [
    "--permission",
    ...WITHHELD_ARGS,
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
  readonly #transport: StreamTransport;
  readonly #exitListeners: ExitListener[] = [];
  #exit: { code: number | null; signal: string | null } | undefined;
  /** The process has ended, so its pid may belong to another one; its last messages may still come. */
  #gone = false;

  constructor(child: ChildProcess, ownGroup: boolean) {
    this.#child = child;
    this.#ownGroup = ownGroup;
    const pipes: readonly unknown[] = child.stdio;
    const toChild = pipes[CHILD_BINARY_IN_FD] as Writable;
    const fromChild = pipes[CHILD_BINARY_OUT_FD] as Readable;
    this.#transport = new StreamTransport(
      {
        send: (message) =>
          child.connected &&
          child.send(message as object, (error) => {
            // Delivery failures surface as a disconnect or exit; nothing to do per message.
            void error;
          }),
        onMessage: (listener) => child.on("message", (message: unknown) => listener(message)),
        onDisconnect: (listener) => child.once("disconnect", listener),
        isConnected: () => child.connected,
        close: () => {
          if (child.connected) child.disconnect();
        },
      },
      toChild,
      fromChild,
    );
    child.once("exit", (code, signal) => this.#exited(code, signal));
    // A spawn failure emits "error" and possibly no "exit".
    child.once("error", () => {
      if (child.pid === undefined) this.#finish(null, null);
    });
  }

  get pid(): number | undefined {
    return this.#child.pid;
  }

  send(message: unknown): boolean {
    return this.#transport.send(message);
  }

  onMessage(listener: (message: unknown) => void): void {
    this.#transport.onMessage(listener);
  }

  onConnect(listener: () => void): void {
    this.#transport.onConnect(listener);
  }

  onDisconnect(listener: () => void): void {
    this.#transport.onDisconnect(listener);
  }

  openStream(): OutgoingBinaryStream {
    return this.#transport.openStream();
  }

  onStream(listener: (stream: IncomingBinaryStream) => void): void {
    this.#transport.onStream(listener);
  }

  close(): void {
    this.#transport.close();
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
    if (pid === undefined || this.#gone) {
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

  /**
   * The process is gone, but what it sent last may still be unread in the pipe: Node tells the exit
   * first when this process was busy. The exit is reported after those messages, because a worker's
   * last ones name the temporary files to remove and carry its result.
   */
  #exited(code: number | null, signal: string | null): void {
    this.#gone = true;
    if (!this.#child.connected) {
      this.#finish(code, signal);
      return;
    }
    let heard = false;
    this.#child.on("message", () => {
      heard = true;
    });
    let late: NodeJS.Timeout;
    const wait = (): void => {
      heard = false;
      // This process may be behind by more than the limit: it reads once more before it decides, and
      // goes on as long as there is something to read.
      late = setTimeout(
        () =>
          setImmediate(() => {
            if (heard && this.#exit === undefined) wait();
            else this.#finish(code, signal);
          }),
        LAST_MESSAGES_TIMEOUT_MS,
      );
    };
    wait();
    this.#child.once("disconnect", () => {
      clearTimeout(late);
      this.#finish(code, signal);
    });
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
