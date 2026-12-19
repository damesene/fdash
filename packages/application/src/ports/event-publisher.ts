import type { CoreEvent } from "../events.ts";

/**
 * Publishes core events. Fire and forget: publishing never fails and never blocks the caller; slow
 * subscribers are the adapter's problem.
 */
export interface EventPublisher {
  publish(event: CoreEvent): void;
}
