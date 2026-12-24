import type { CoreStatusMessage } from "@fdash-app/contracts";
import type { ElectronPortLike } from "../../shared/channel-port.ts";
import type { DesktopLog } from "../logging/desktop-log.ts";
import { exitCodeText } from "../logging/failure-report.ts";
import { LineSplitter } from "../logging/line-splitter.ts";
import type { CoreStart, LaunchCore, RunningCore } from "./running-core.ts";

/** A page's `webContents`, as far as its channel needs it. */
export interface PageContents {
  isDestroyed(): boolean;
  once(event: "destroyed", listener: () => void): unknown;
}

export interface CoreProcessOptions<Contents extends PageContents> {
  readonly launch: LaunchCore;
  readonly start: CoreStart;
  /** Hands the page one end of a new channel and answers the core's. */
  readonly openChannel: (contents: Contents) => ElectronPortLike;
  /** Receives the core's stdout and stderr, its exits and restarts. */
  readonly log: DesktopLog;
  /** Also copies the core's output to this process's stdout and stderr (development). */
  readonly echo: boolean;
  /** The core could not start; `message` is meant for the user. */
  readonly onFailed: (message: string) => void;
}

/** Exit code of a requested restart (brief 8.4, `ProcessExitLifecycle`). */
const RESTART_EXIT_CODE = 75;
/** Unexpected exits within this time count towards {@link MAX_QUICK_CRASHES}. */
const CRASH_WINDOW_MS = 60_000;
const MAX_QUICK_CRASHES = 3;
/** How long a scheme request waits for the core to start (a first start runs migrations). */
const READY_TIMEOUT_MS = 60_000;
/** After an exit, how long its last output may take to arrive before the exit is handled. */
const OUTPUT_DRAIN_MS = 1_000;

/**
 * The core in a process of its own (ADR-0006), never in the main process: a crash or memory blow-up of
 * the core does not close the windows. It is restarted when it asks for it (exit 75) or crashes (at
 * most {@link MAX_QUICK_CRASHES} times a minute), and every window gets a new channel; its page then
 * reconnects and reloads its state. Which core it is and how it is reached is up to `launch`.
 */
export class CoreProcess<Contents extends PageContents> {
  readonly #options: CoreProcessOptions<Contents>;
  readonly #windows = new Set<Contents>();
  #core: RunningCore | undefined;
  #ready = false;
  #stopping = false;
  #crashes: number[] = [];
  #nextWindowId = 1;
  readonly #readyWaiters = new Set<(ready: boolean) => void>();
  readonly #exitWaiters = new Set<(code: number) => void>();

  constructor(options: CoreProcessOptions<Contents>) {
    this.#options = options;
  }

  start(): void {
    this.#ready = false;
    let core: RunningCore;
    try {
      core = this.#options.launch(this.#options.start, {
        onStatus: (status) => this.#status(status),
        onExit: (code) => {
          // Requests and windows from now on are for the next run.
          this.#ready = false;
          for (const exited of this.#exitWaiters) exited(code);
          // Its last stderr lines (an uncaught exception) may arrive after the exit event.
          const timeout = new Promise((resolve) => setTimeout(resolve, OUTPUT_DRAIN_MS));
          void Promise.race([drained, timeout]).then(() => this.#exited(core, code));
        },
      });
    } catch (error) {
      this.#status({ type: "failed", message: `The fdash core cannot be started: ${String(error)}` });
      return;
    }
    this.#core = core;
    this.#options.log.coreStarted();
    const drained = Promise.all([
      this.#pipe(core.stdout, "stdout", process.stdout),
      this.#pipe(core.stderr, "stderr", process.stderr),
    ]);
  }

  /** Splits one output stream of the core into lines for the log; resolves when it ends. */
  #pipe(
    stream: NodeJS.ReadableStream | null,
    name: "stdout" | "stderr",
    echo: NodeJS.WritableStream,
  ): Promise<void> {
    if (stream === null) return Promise.resolve();
    const lines = new LineSplitter((line) => this.#options.log.coreLine(name, line));
    stream.setEncoding("utf8");
    stream.on("data", (chunk: string) => {
      lines.push(chunk);
      if (this.#options.echo) echo.write(chunk);
    });
    return new Promise((resolve) => {
      const done = () => {
        lines.end();
        resolve();
      };
      stream.once("end", done);
      stream.once("close", done);
    });
  }

  /** Hands `contents` a channel now and after every restart; forgotten when it is destroyed. */
  connectWindow(contents: Contents): void {
    if (!this.#windows.has(contents)) {
      this.#windows.add(contents);
      contents.once("destroyed", () => this.#windows.delete(contents));
    }
    if (this.#ready) this.#sendChannel(contents);
  }

  /**
   * Answers a request of the `fdash:` scheme, once the core is ready (the page loads while it starts);
   * with 503 when it does not become ready in time or failed for good.
   */
  async fetch(request: Request): Promise<Response> {
    const core = (await this.#whenReady()) ? this.#core : undefined;
    return core?.fetch(request) ?? new Response("The fdash core is not running", { status: 503 });
  }

  /** Asks the core to shut down (jobs stop, the database closes); resolves when it exited. */
  stop(): Promise<void> {
    this.#stopping = true;
    const core = this.#core;
    if (core === undefined) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(() => core.kill(), 10_000);
      this.#exitWaiters.add((code) => {
        clearTimeout(timer);
        this.#options.log.info("The fdash core stopped", { exitCode: exitCodeText(code) });
        resolve();
      });
      core.shutdown();
    });
  }

  #whenReady(): Promise<boolean> {
    if (this.#ready) return Promise.resolve(true);
    if (this.#stopping) return Promise.resolve(false);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.#readyWaiters.delete(done);
        resolve(false);
      }, READY_TIMEOUT_MS);
      const done = (ready: boolean) => {
        clearTimeout(timer);
        resolve(ready);
      };
      this.#readyWaiters.add(done);
    });
  }

  #settleWaiters(ready: boolean): void {
    const waiters = [...this.#readyWaiters];
    this.#readyWaiters.clear();
    for (const done of waiters) done(ready);
  }

  #status(status: CoreStatusMessage): void {
    if (status.type === "ready") {
      this.#ready = true;
      this.#settleWaiters(true);
      for (const contents of this.#windows) this.#sendChannel(contents);
    } else {
      this.#options.log.error("The fdash core cannot start", { reason: status.message });
      this.#stopping = true;
      this.#settleWaiters(false);
      this.#options.onFailed(status.message);
    }
  }

  #exited(core: RunningCore, code: number): void {
    if (this.#core !== core) return;
    this.#core = undefined;
    this.#ready = false;
    const { log } = this.#options;
    // Asked to stop (`stop` logs it) or failed to start (already logged).
    if (this.#stopping) return;
    if (code === RESTART_EXIT_CODE) log.info("The fdash core asked for a restart");
    else
      log.error("The fdash core exited unexpectedly", {
        exitCode: exitCodeText(code),
        lastErrors: log.coreErrors(),
      });
    if (code !== RESTART_EXIT_CODE) {
      const now = Date.now();
      this.#crashes = [...this.#crashes.filter((at) => now - at < CRASH_WINDOW_MS), now];
      if (this.#crashes.length > MAX_QUICK_CRASHES) {
        this.#stopping = true;
        this.#settleWaiters(false);
        this.#options.onFailed(
          `The fdash core stopped ${MAX_QUICK_CRASHES + 1} times within a minute (exit code ${exitCodeText(code)}).`,
        );
        return;
      }
    }
    this.start();
  }

  #sendChannel(contents: Contents): void {
    if (this.#core === undefined || contents.isDestroyed()) return;
    const windowId = String(this.#nextWindowId++);
    this.#core.openWindow(windowId, this.#options.openChannel(contents));
  }
}
