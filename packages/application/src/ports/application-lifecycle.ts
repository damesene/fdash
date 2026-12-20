/**
 * Process-level lifecycle of the application. The Node server implements a restart as a controlled
 * exit with the restart exit code, and relies on the container's restart policy
 * (`restart: unless-stopped`) to start it again; a desktop shell restarts in its own way (brief 8.4).
 */
export interface ApplicationLifecycle {
  /**
   * Identifies this start of the application. Clients compare it after reconnecting and reload when
   * it changed, so they pick up plugins applied at startup.
   */
  readonly startId: string;

  /**
   * Restarts the application. Called once, by the restart coordinator, after jobs were interrupted or
   * have finished. Resolves when shutdown has begun; the process may end before anything after it runs.
   */
  restart(): Promise<void>;
}
