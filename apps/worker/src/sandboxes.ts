import { type ForkProcessLauncher, sandboxArgument } from "@fdash-app/adapters-node";

type ProcessSpec = Parameters<ForkProcessLauncher["spawn"]>[0];
type ManagedProcess = ReturnType<ForkProcessLauncher["spawn"]>;

/**
 * Starts the plugin sandboxes of a worker and ends them with it. A sandbox ends when its link does, but one
 * in an endless loop never hears of it, and nobody is left to kill it once the worker is gone.
 */
export class Sandboxes {
  readonly #launcher: ForkProcessLauncher;
  readonly #jobId: string;
  readonly #running = new Set<ManagedProcess>();

  constructor(launcher: ForkProcessLauncher, jobId: string) {
    this.#launcher = launcher;
    this.#jobId = jobId;
  }

  spawn(spec: ProcessSpec): ManagedProcess {
    const sandbox = this.#launcher.spawn({
      ...spec,
      // The server finds it by that when the worker is killed.
      args: [...(spec.args ?? []), sandboxArgument(this.#jobId)],
    });
    this.#running.add(sandbox);
    sandbox.onExit(() => this.#running.delete(sandbox));
    return sandbox;
  }

  /** Kills those that still run. */
  end(): void {
    for (const sandbox of this.#running) sandbox.kill("SIGKILL");
  }
}
