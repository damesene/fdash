import type { CoreEvent } from "../events.ts";

/** Ends a subscription to events. */
export type Unsubscribe = () => void;

/**
 * Publishes core events. Fire and forget: publishing never fails and never blocks the caller; slow
 * subscribers are the adapter's problem.
 */
export interface EventPublisher {
  publish(event: CoreEvent): void;
}
