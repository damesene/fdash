import type { CoreEvent, EventPublisher, Logger, Unsubscribe } from "@fdash-app/application";

export type EventListener = (event: CoreEvent) => void;

/**
 * Synchronous in-process fan-out of core events. The transport subscribes; a throwing subscriber
 * is logged and never affects the publisher or other subscribers.
 */
export class InProcessEventBus implements EventPublisher {
  readonly #listeners = new Set<EventListener>();
  readonly #logger: Logger;

  constructor(logger: Logger) {
    this.#logger = logger;
  }

  publish(event: CoreEvent): void {
    for (const listener of this.#listeners) {
      try {
        listener(event);
      } catch (error) {
        this.#logger.error("Event subscriber failed", { eventType: event.type, error: String(error) });
      }
    }
  }

  subscribe(listener: EventListener): Unsubscribe {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }
}
