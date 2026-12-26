import type { CoreStatusMessage } from "@fdash-app/contracts";
import type { ElectronPortLike } from "../../shared/channel-port.ts";

/** What every core needs from the app to start. */
export interface CoreStart {
  /** The application folder (`apps/`, `plugins/`, `node_modules/`). */
  readonly appDir: string;
  /** Where the core keeps `fdash.toml`, the state files and the job database. */
  readonly stateDir: string;
  /** The core's build version (About, `/health`). */
  readonly version: string;
}

interface CoreEvents {
  readonly onStatus: (status: CoreStatusMessage) => void;
  /** Called once, when the process has ended. */
  readonly onExit: (code: number) => void;
}

/**
 * One run of a core and how the app talks to it. What a kind of core needs (its process, its link, the
 * relay of windows and requests) is behind this; `CoreProcess` knows nothing of it.
 */
export interface RunningCore {
  readonly stdout: NodeJS.ReadableStream | null;
  readonly stderr: NodeJS.ReadableStream | null;
  /** Serves the core's end of a page's channel. It closes when the core ends. */
  openWindow(windowId: string, port: ElectronPortLike): void;
  /** Answers a request of the `fdash:` scheme. */
  fetch(request: Request): Promise<Response>;
  /** Asks the core to end (jobs stop, the database closes). */
  shutdown(): void;
  kill(): void;
}

/** Starts a core. Throws when there is no process. */
export type LaunchCore = (start: CoreStart, events: CoreEvents) => RunningCore;
