import type { ApplicationLifecycle, Logger } from "@fdash-app/application";

/**
 * Exit code that means "restart me" (EX_TEMPFAIL). In Docker the restart policy
 * `restart: unless-stopped` starts the container again (brief 8.4, 13).
 */
export const RESTART_EXIT_CODE = 75;

/**
 * Restart of the Node server: run the shutdown hook (close the HTTP server, flush logs, close the
 * database), then exit with {@link RESTART_EXIT_CODE}. A second call while shutting down is ignored.
 */
export class ProcessExitLifecycle implements ApplicationLifecycle {
  readonly startId: string;
  readonly #shutdown: () => Promise<void>;
  readonly #exit: (code: number) => void;
  readonly #logger: Logger;
  #restarting = false;

  constructor(options: {
    readonly startId: string;
    readonly shutdown: () => Promise<void>;
    readonly exit: (code: number) => void;
    readonly logger: Logger;
  }) {
    this.startId = options.startId;
    this.#shutdown = options.shutdown;
    this.#exit = options.exit;
    this.#logger = options.logger;
  }

  async restart(): Promise<void> {
    if (this.#restarting) {
      return;
    }
    this.#restarting = true;
    this.#logger.info("Restarting fdash", { exitCode: RESTART_EXIT_CODE });
    try {
      await this.#shutdown();
    } catch (error) {
      this.#logger.error("Shutdown before restart failed", { error: String(error) });
    }
    this.#exit(RESTART_EXIT_CODE);
  }
}
