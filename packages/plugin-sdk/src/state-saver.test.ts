import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SAVE_STATE_INTERVAL_MS, StateSaver } from "./state-saver.ts";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function setup(state?: number) {
  const sent: unknown[] = [];
  const timers = { setTimeout: (handler: () => void, ms: number) => setTimeout(handler, ms) };
  return { sent, saver: new StateSaver(timers, (next) => sent.push(next), state) };
}

describe("StateSaver", () => {
  it("sends the first change at once, then the newest one per interval, the last always", () => {
    const { sent, saver } = setup();
    for (const state of [1, 2, 3]) saver.save(() => state);
    expect(sent).toEqual([1]);
    vi.advanceTimersByTime(SAVE_STATE_INTERVAL_MS);
    expect(sent).toEqual([1, 3]);
    saver.save(() => 4);
    expect(sent).toEqual([1, 3]);
    vi.advanceTimersByTime(SAVE_STATE_INTERVAL_MS);
    expect(sent).toEqual([1, 3, 4]);
    vi.advanceTimersByTime(SAVE_STATE_INTERVAL_MS * 3);
    saver.save(() => 5);
    expect(sent).toEqual([1, 3, 4, 5]);
  });

  it("sends nothing fdash has already, also when a change was taken back", () => {
    const { sent, saver } = setup(7);
    saver.save(() => 7);
    expect(sent).toEqual([]);
    saver.save(() => 8);
    saver.save(() => 9);
    saver.save(() => 8);
    vi.advanceTimersByTime(SAVE_STATE_INTERVAL_MS);
    expect(sent).toEqual([8]);
  });

  it("asks for the state only when it is sent, once per interval", () => {
    const { sent, saver } = setup();
    let asked = 0;
    const scroll = () =>
      saver.save(() => {
        asked += 1;
        return 5;
      });
    for (let event = 0; event < 20; event += 1) scroll();
    expect(asked).toBe(1);
    vi.advanceTimersByTime(SAVE_STATE_INTERVAL_MS);
    expect(asked).toBe(2);
    // Also while the state stays the same.
    for (let event = 0; event < 20; event += 1) scroll();
    expect([asked, sent]).toEqual([2, [5]]);
  });

  it("sends what waits when the page goes, and nothing of a file it left", () => {
    const { sent, saver } = setup();
    saver.save(() => 1);
    saver.save(() => 2);
    saver.flush();
    expect(sent).toEqual([1, 2]);
    saver.save(() => 3);
    saver.reset();
    vi.advanceTimersByTime(SAVE_STATE_INTERVAL_MS);
    expect(sent).toEqual([1, 2]);
    saver.save(() => 2);
    expect(sent).toEqual([1, 2, 2]);
  });
});
