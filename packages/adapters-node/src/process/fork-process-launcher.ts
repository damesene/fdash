import { type ChildProcess, type CommonOptions, fork, type StdioOptions, spawn } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import type {
  ExitListener,
  IncomingBinaryStream,
  ManagedProcess,
  MessageTransport,
  OutgoingBinaryStream,
  ProcessLauncher,
  ProcessPermissions,
  ProcessSpec,
} from "@fdash-app/application";
import { CHILD_BINARY_IN_FD, CHILD_BINARY_OUT_FD } from "./binary-fds.ts";
import { childEnvironment, parentEnvironment } from "./child-environment.ts";
import { FramedTransport } from "./framed-transport.ts";
import { StreamTransport } from "./stream-transport.ts";

/** For a Node child: input ignored, output and errors shared, then the message channel and the two byte pipes. */
const FORK_STDIO: StdioOptions = ["ignore", "inherit", "inherit", "ipc", "pipe", "pipe"];
/** For a program: the link is its input and output, its errors are shared. */
const LINK_STDIO: StdioOptions = ["pipe", "pipe", "inherit"];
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
 * An entry that is not a JavaScript or TypeScript module is an executable (the worker of the Rust core,
 * docs/progress/rust-plan.md section 5). It is started as it is, with `runtimeArgs` before `args`, and its link
 * is its stdin and stdout ({@link FramedTransport}).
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
    const { child, link } = startChild(spec, options);
    return new ChildOfLauncher(child, link, ownGroup);
  }
}

function startChild(
  spec: ProcessSpec,
  options: CommonOptions & { detached: boolean },
): { readonly child: ChildProcess; readonly link: ChildLink } {
  const args = [...(spec.args ?? [])];
  const runtimeArgs = [...(spec.runtimeArgs ?? [])];
  if (NODE_MODULE.test(spec.entry)) {
    const execArgv = [...runtimeArgs, ...permissionArgs(spec.permissions)];
    const child = fork(spec.entry, args, { ...options, execArgv, serialization: "json", stdio: FORK_STDIO });
    return { child, link: forkLink(child) };
  }
  if (spec.permissions !== undefined) throw new Error("Only a Node module runs under the permission model");
  const child = spawn(spec.entry, [...runtimeArgs, ...args], { ...options, stdio: LINK_STDIO });
  return { child, link: stdioLink(child) };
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

/** The link of a child, and what tells whether something more may come after its exit. */
interface ChildLink {
  readonly transport: MessageTransport;
  isOpen(): boolean;
  onMessage(listener: () => void): void;
  onEnded(listener: () => void): void;
}

function forkLink(child: ChildProcess): ChildLink {
  const pipes: readonly unknown[] = child.stdio;
  const transport = new StreamTransport(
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
    pipes[CHILD_BINARY_IN_FD] as Writable,
    pipes[CHILD_BINARY_OUT_FD] as Readable,
  );
  return {
    transport,
    isOpen: () => child.connected,
    onMessage: (listener) => child.on("message", listener),
    onEnded: (listener) => child.once("disconnect", listener),
  };
}

function stdioLink(child: ChildProcess): ChildLink {
  const { stdin, stdout } = child;
  if (stdin === null || stdout === null) throw new Error("The process was started without pipes");
  let open = true;
  const transport = new FramedTransport(stdout, stdin, (problem) => {
    // Its user learns of it as of a crash.
    process.stderr.write(`fdash: process ${child.pid} broke its link, so it is ended: ${problem}\n`);
    child.kill("SIGKILL");
  });
  transport.onDisconnect(() => {
    open = false;
  });
  return {
    transport,
    isOpen: () => open,
    onMessage: (listener) => transport.onMessage(listener),
    onEnded: (listener) => transport.onDisconnect(listener),
  };
}

class ChildOfLauncher implements ManagedProcess {
  readonly #child: ChildProcess;
  readonly #ownGroup: boolean;
  readonly #link: ChildLink;
  readonly #transport: MessageTransport;
  readonly #exitListeners: ExitListener[] = [];
  #exit: { code: number | null; signal: string | null } | undefined;
  /** The process has ended, so its pid may belong to another one; its last messages may still come. */
  #gone = false;

  constructor(child: ChildProcess, link: ChildLink, ownGroup: boolean) {
    this.#child = child;
    this.#ownGroup = ownGroup;
    this.#link = link;
    this.#transport = link.transport;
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
    if (!this.#link.isOpen()) {
      this.#finish(code, signal);
      return;
    }
    let heard = false;
    this.#link.onMessage(() => {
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
    this.#link.onEnded(() => {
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
