import { SCREEN_LIMITS } from "@fdash-app/contracts";
import { utf8Length } from "../utf8.ts";

/** Left for the numbers around what an update tells. */
const SPARE_BYTES = 1024;
const MOST_BYTES = SCREEN_LIMITS.updateBytes - SPARE_BYTES;
const kib = (bytes: number) => `${Math.ceil(bytes / 1024)} KiB`;

/** A screen, or something it asks fdash for, that is more than an update takes. Its text is for the user and for the author. */
export class TooMuchError extends Error {
  constructor(what: string, bytes: number) {
    super(`${what} is ${kib(bytes)}, and a screen can take ${kib(SCREEN_LIMITS.updateBytes)} at once`);
  }
}

/** Why `value` cannot go out in one update. */
export function tooMuch(what: string, value: unknown): TooMuchError | undefined {
  const bytes = sizeOf(value);
  return bytes > MOST_BYTES ? new TooMuchError(what, bytes) : undefined;
}

const sizeOf = (value: unknown) => utf8Length(JSON.stringify(value));

/** The calls in as few updates as they fit into; the first one is sent with `changes`. */
export function parcels<Call>(changes: unknown, calls: readonly Call[]): readonly Call[][] {
  const all: Call[][] = [[]];
  let room = MOST_BYTES - sizeOf(changes);
  for (const call of calls) {
    const size = sizeOf(call) + 1;
    if (size > room) {
      all.push([]);
      room = MOST_BYTES;
    }
    all.at(-1)?.push(call);
    room -= size;
  }
  return all;
}
