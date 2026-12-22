import type { Logger, Maintenance } from "@fdash-app/application";

/** The interval timer functions the schedule needs (Node's globals in production). */
export interface IntervalTimers {
  setInterval(callback: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

export interface MaintenanceSchedule {
  /** Resolves when the run at startup has finished. */
  readonly firstRun: Promise<void>;
  stop(): void;
}

/** How often maintenance runs (plan sweep and job pruning, brief 10.3 and 10.4). */
export const MAINTENANCE_INTERVAL_MS = 10 * 60 * 1000;

/**
 * Runs maintenance once at startup and then every `intervalMs`. A run never overlaps the previous
 * one; a failure is logged and the next run happens as planned.
 */
export function scheduleMaintenance(
  maintenance: Pick<Maintenance, "run">,
  options: { readonly timers: IntervalTimers; readonly intervalMs: number; readonly logger: Logger },
): MaintenanceSchedule {
  let running: Promise<void> | undefined;
  const runOnce = (): Promise<void> => {
    if (running !== undefined) return running;
    running = maintenance
      .run()
      .then(
        () => undefined,
        (error: unknown) => options.logger.error("Maintenance failed", { error: String(error) }),
      )
      .finally(() => {
        running = undefined;
      });
    return running;
  };
  const firstRun = runOnce();
  const handle = options.timers.setInterval(() => void runOnce(), options.intervalMs);
  return { firstRun, stop: () => options.timers.clearInterval(handle) };
}
