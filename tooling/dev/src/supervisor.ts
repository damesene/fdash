/** The server asks its supervisor to start it again (brief 8.4). */
const RESTART_EXIT_CODE = 75;

/** A started server process, as the supervisor needs it. */
export interface SupervisedChild {
  onExit(listener: (code: number | null) => void): void;
  /** Ends it. `fromTerminal`: the key that ends the supervisor has reached the server as well. */
  stop(fromTerminal: boolean): void;
}

export interface SupervisorDeps {
  /** Starts the server command. */
  readonly start: () => SupervisedChild;
  readonly log: (message: string) => void;
  /** Ends the supervisor with this exit code. */
  readonly exit: (code: number) => void;
  /** For development: what turns changed sources into the server that `start` starts. */
  readonly development?: Development;
}

export interface Development {
  /** Calls back when sources have changed. */
  readonly watch: (onChange: () => void) => void;
  /** Builds what changed; false when that failed, which it has told the user. */
  readonly build: () => Promise<boolean>;
}

/**
 * Keeps the development and e2e server running across a controlled restart (brief 8.4): the server exits with
 * code 75 and is started again at once, as Docker's restart policy does in production. Any other exit ends
 * the supervisor with that code.
 *
 * In `development` it also builds first and after every change, and starts the server again only after a good
 * build: the running one stays meanwhile and when a build fails. After a crash it waits for a change.
 */
export class Supervisor {
  readonly #deps: SupervisorDeps;
  #child: SupervisedChild | undefined;
  #stopping = false;
  #replacing = false;
  #building = false;
  #changed = false;

  constructor(deps: SupervisorDeps) {
    this.#deps = deps;
  }

  /** Settles when the server was started for the first time, or the first build failed. */
  async start(): Promise<void> {
    const { development } = this.#deps;
    if (development === undefined) {
      this.#spawn();
      return;
    }
    development.watch(() => void this.#renew(development));
    await this.#renew(development);
  }

  /** Stops the server and exits with its code. */
  stop(fromTerminal: boolean): void {
    if (this.#stopping) return;
    this.#stopping = true;
    if (this.#child === undefined) this.#deps.exit(0);
    else this.#child.stop(fromTerminal);
  }

  #spawn(): void {
    const child = this.#deps.start();
    this.#child = child;
    child.onExit((code) => this.#onExit(code));
  }

  #onExit(code: number | null): void {
    this.#child = undefined;
    if (this.#stopping) {
      this.#deps.exit(code ?? 0);
      return;
    }
    if (code === RESTART_EXIT_CODE || this.#replacing) {
      if (!this.#replacing) this.#deps.log("The server asked for a restart");
      this.#replacing = false;
      this.#spawn();
      return;
    }
    if (this.#deps.development !== undefined) {
      this.#deps.log(`The server ended with code ${String(code)}; it starts again after a change`);
      return;
    }
    this.#deps.exit(code ?? 1);
  }

  /** Builds until nothing has changed meanwhile, then replaces the server. */
  async #renew({ build }: Development): Promise<void> {
    this.#changed = true;
    if (this.#building) return;
    this.#building = true;
    let good = false;
    while (this.#changed && !this.#stopping) {
      this.#changed = false;
      good = await build();
    }
    this.#building = false;
    if (this.#stopping) return;
    if (!good) {
      const state = this.#child === undefined ? "no server runs" : "the server of the last good build stays";
      this.#deps.log(`The build failed; ${state} until a change builds`);
      return;
    }
    if (this.#child === undefined) this.#spawn();
    else if (!this.#replacing) {
      this.#deps.log("Built; starting the server again");
      this.#replacing = true;
      this.#child.stop(false);
    }
  }
}
