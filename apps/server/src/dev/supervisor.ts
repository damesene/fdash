import { RESTART_EXIT_CODE } from "@fdash-app/adapters-node";

/** A started server process, as the supervisor needs it. */
export interface SupervisedChild {
  onExit(listener: (code: number | null) => void): void;
  kill(): void;
}

export interface SupervisorDeps {
  /** Starts the server command. */
  readonly start: () => SupervisedChild;
  readonly log: (message: string) => void;
  /** Ends the supervisor with this exit code. */
  readonly exit: (code: number) => void;
  /** When given, the supervisor runs until stopped and restarts the server on a source change. */
  readonly watch?: (onChange: () => void) => void;
}

/**
 * Keeps the development and e2e server running across a controlled restart (brief 8.4): the
 * server exits with code 75 and is started again at once, as Docker's restart policy does in
 * production. With `watch` it also restarts on a source change (what `node --watch` did) and
 * waits for a change after a crash; without it, any other exit ends the supervisor with that code.
 */
export class Supervisor {
  readonly #deps: SupervisorDeps;
  #child: SupervisedChild | undefined;
  #stopping = false;
  #changed = false;

  constructor(deps: SupervisorDeps) {
    this.#deps = deps;
  }

  start(): void {
    this.#spawn();
    this.#deps.watch?.(() => this.#onChange());
  }

  /** Stops the server (a signal to the supervisor) and exits with its code. */
  stop(): void {
    this.#stopping = true;
    if (this.#child === undefined) this.#deps.exit(0);
    else this.#child.kill();
  }

  #spawn(): void {
    const child = this.#deps.start();
    this.#child = child;
    child.onExit((code) => this.#onExit(child, code));
  }

  #onExit(child: SupervisedChild, code: number | null): void {
    if (child !== this.#child) return;
    this.#child = undefined;
    if (this.#stopping) {
      this.#deps.exit(code ?? 0);
      return;
    }
    if (code === RESTART_EXIT_CODE || this.#changed) {
      this.#deps.log(this.#changed ? "Sources changed; restarting the server" : "Restart requested");
      this.#changed = false;
      this.#spawn();
      return;
    }
    if (this.#deps.watch !== undefined) {
      this.#deps.log(`The server exited with code ${String(code)}; waiting for a change`);
      return;
    }
    this.#deps.exit(code ?? 1);
  }

  #onChange(): void {
    if (this.#stopping) return;
    if (this.#child === undefined) {
      this.#deps.log("Sources changed; starting the server");
      this.#spawn();
      return;
    }
    this.#changed = true;
    this.#child.kill();
  }
}
