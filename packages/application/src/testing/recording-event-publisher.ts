import type { CoreEvent } from "../events.ts";
import type { EventPublisher } from "../ports/event-publisher.ts";

export class RecordingEventPublisher implements EventPublisher {
  readonly events: CoreEvent[] = [];

  publish(event: CoreEvent): void {
    this.events.push(event);
  }

  ofType<T extends CoreEvent["type"]>(type: T): Extract<CoreEvent, { type: T }>[] {
    return this.events.filter((event): event is Extract<CoreEvent, { type: T }> => event.type === type);
  }
}
