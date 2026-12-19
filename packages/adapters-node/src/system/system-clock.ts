import type { Clock } from "@fdash/application";

export class SystemClock implements Clock {
  now(): number {
    return Date.now();
  }
}
