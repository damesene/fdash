import {
  type CoreControlMessage,
  type CoreStatusMessage,
  CoreStatusMessageSchema,
  type SchemeRequest,
} from "@fdash-app/contracts";
import { MessageChannelMain, type UtilityProcess, utilityProcess, type WebContents } from "electron";
import { type ChannelPort, electronChannel } from "../shared/channel-port.ts";

export interface CoreProcessOptions {
  /** The built core entry (`apps/desktop/dist/core/core-main.js`). */
  readonly entry: string;
  /** The application folder (`apps/`, `plugins/`, `node_modules/`). */
  readonly appDir: string;
  /** Where the core keeps `fdash.yaml`, the state files and the job database. */
  readonly stateDir: string;
  /** The core's build version (About, `/health`). */
  readonly version: string;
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

/**
 * The core in its own Electron utility process (ADR-0006), never in the main process: a crash or
 * memory blow-up of the core does not close the windows. It is restarted when it asks for it
 * (exit 75) or crashes (at most {@link MAX_QUICK_CRASHES} times a minute), and every window gets a
 * new channel; its page then reconnects and reloads its state.
 */
export class CoreProcess {
  readonly #options: CoreProcessOptions;
  readonly #windows = new Set<WebContents>();
  #child: UtilityProcess | undefined;
  #ready = false;
  #stopping = false;
  #crashes: number[] = [];
  #nextWindowId = 1;
  readonly #readyWaiters = new Set<(ready: boolean) => void>();

  constructor(options: CoreProcessOptions) {
    this.#options = options;
  }

  start(): void {
    const { entry, appDir, stateDir, version } = this.#options;
    const child = utilityProcess.fork(
      entry,
      ["--app-dir", appDir, "--state-dir", stateDir, "--version", version],
      {
        serviceName: "fdash core",
        stdio: "inherit",
      },
    );
    this.#child = child;
    this.#ready = false;
    child.on("message", (data: unknown) => this.#status(parseStatus(data)));
    child.on("exit", (code) => this.#exited(child, code));
  }

  /** Hands `contents` a channel now and after every restart; forgotten when it is destroyed. */
  connectWindow(contents: WebContents): void {
    if (!this.#windows.has(contents)) {
      this.#windows.add(contents);
      contents.once("destroyed", () => this.#windows.delete(contents));
    }
    if (this.#ready) this.#sendChannel(contents);
  }

  /**
   * Sends a scheme request to the core with its own port, once it is ready (the page loads while
   * the core starts); `undefined` when it does not become ready in time or failed for good.
   */
  async sendScheme(request: SchemeRequest): Promise<ChannelPort | undefined> {
    if (!(await this.#whenReady())) return undefined;
    const child = this.#child;
    if (child === undefined) return undefined;
    const { port1, port2 } = new MessageChannelMain();
    this.#control(child, { type: "scheme", request }, port1);
    return electronChannel(port2);
  }

  /** Asks the core to shut down (jobs stop, the database closes); resolves when it exited. */
  stop(): Promise<void> {
    this.#stopping = true;
    const child = this.#child;
    if (child === undefined) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(() => child.kill(), 10_000);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
      this.#control(child, { type: "shutdown" });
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

  #status(status: CoreStatusMessage | undefined): void {
    if (status?.type === "ready") {
      this.#ready = true;
      this.#settleWaiters(true);
      for (const contents of this.#windows) this.#sendChannel(contents);
    } else if (status?.type === "failed") {
      this.#stopping = true;
      this.#settleWaiters(false);
      this.#options.onFailed(status.message);
    }
  }

  #exited(child: UtilityProcess, code: number): void {
    if (this.#child !== child) return;
    this.#child = undefined;
    this.#ready = false;
    if (this.#stopping) return;
    if (code !== RESTART_EXIT_CODE) {
      const now = Date.now();
      this.#crashes = [...this.#crashes.filter((at) => now - at < CRASH_WINDOW_MS), now];
      if (this.#crashes.length > MAX_QUICK_CRASHES) {
        this.#stopping = true;
        this.#settleWaiters(false);
        this.#options.onFailed(
          `The fdash core stopped ${MAX_QUICK_CRASHES + 1} times within a minute (exit code ${code}).`,
        );
        return;
      }
    }
    this.start();
  }

  #sendChannel(contents: WebContents): void {
    const child = this.#child;
    if (child === undefined || contents.isDestroyed()) return;
    const { port1, port2 } = new MessageChannelMain();
    this.#control(child, { type: "window", windowId: String(this.#nextWindowId++) }, port1);
    contents.postMessage("fdash:core-channel", null, [port2]);
  }

  #control(child: UtilityProcess, message: CoreControlMessage, port?: Electron.MessagePortMain): void {
    child.postMessage(JSON.stringify(message), port === undefined ? [] : [port]);
  }
}

function parseStatus(data: unknown): CoreStatusMessage | undefined {
  if (typeof data !== "string") return undefined;
  try {
    const parsed = CoreStatusMessageSchema.safeParse(JSON.parse(data));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}
