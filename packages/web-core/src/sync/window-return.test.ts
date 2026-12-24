import { describe, expect, it } from "vitest";
import type { WindowSignal } from "../ports/platform.ts";
import { INITIAL_WINDOW_RETURN, nextWindowReturn, RETURN_RELOAD_INTERVAL_MS } from "./window-return.ts";

/** The times at which the signals, each with its time, ask for a reload. */
function reloads(...signals: readonly (readonly [number, WindowSignal])[]): number[] {
  let state = INITIAL_WINDOW_RETURN;
  const times: number[] = [];
  for (const [now, signal] of signals) {
    const outcome = nextWindowReturn(state, signal, now);
    state = outcome.state;
    if (outcome.reload) times.push(now);
  }
  return times;
}

describe("coming back to the window", () => {
  it("reloads when the lost focus comes back and when a hidden window is shown again", () => {
    expect(reloads([10, "blurred"], [20, "focused"])).toEqual([20]);
    expect(reloads([10, "hidden"], [20, "shown"])).toEqual([20]);
  });

  it("does nothing for a focus that was never lost (it came from a frame of the page)", () => {
    expect(reloads([10, "focused"], [5000, "focused"], [9000, "shown"])).toEqual([]);
  });

  it("reloads once for a return that reports both, in either order", () => {
    const away = [
      [10, "blurred"],
      [11, "hidden"],
    ] as const;
    expect(reloads(...away, [5000, "shown"], [5003, "focused"])).toEqual([5000]);
    expect(reloads(...away, [5000, "focused"], [5003, "shown"])).toEqual([5000]);
  });

  it("reloads again when a window shown without the focus gets it later", () => {
    expect(reloads([10, "blurred"], [11, "hidden"], [5000, "shown"], [60_000, "focused"])).toEqual([
      5000, 60_000,
    ]);
  });

  it("keeps an interval between reloads while switching back and forth", () => {
    const last = 100 + RETURN_RELOAD_INTERVAL_MS;
    expect(
      reloads(
        [0, "blurred"],
        [100, "focused"],
        [200, "blurred"],
        [last - 1, "focused"],
        [last - 1, "blurred"],
        [last, "focused"],
      ),
    ).toEqual([100, last]);
  });

  it("is not held up by a clock set back", () => {
    expect(reloads([0, "blurred"], [90_000, "focused"], [90_001, "blurred"], [500, "focused"])).toEqual([
      90_000, 500,
    ]);
  });
});
