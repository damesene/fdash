import type { Clock } from "@fdash-app/application";

export class SystemClock implements Clock {
  now(): number {
    return Date.now();
  }
}
