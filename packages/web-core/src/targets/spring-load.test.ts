import { describe, expect, it } from "vitest";
import { SPRING_LOAD_MS } from "../gestures/gesture-constants.ts";
import type { DropTarget } from "./drag-drop.ts";
import { IDLE_SPRING_LOAD, type SpringLoad, type SpringLoadInput, springLoad } from "./spring-load.ts";

const tab = (tabId: string): DropTarget => ({ kind: "tab", tabId });
const row: DropTarget = { kind: "row", panel: 0, name: "docs", index: 2 };

/** Feeds the machine a sequence of (time, target) from the idle state; returns every step. */
function run(events: readonly [number, DropTarget | null][], extra: Partial<SpringLoadInput> = {}) {
  let state: SpringLoad = IDLE_SPRING_LOAD;
  return events.map(([now, target]) => {
    const step = springLoad(state, { target, pointer: "touch", shownTabId: "shown", now, ...extra });
    state = step.state;
    return step;
  });
}

describe("springLoad", () => {
  it("opens a tab the finger rests on for SPRING_LOAD_MS, once", () => {
    const steps = run([
      [1000, tab("other")],
      [1000 + SPRING_LOAD_MS - 1, tab("other")],
      [1000 + SPRING_LOAD_MS, tab("other")],
      [1000 + SPRING_LOAD_MS + 500, tab("other")],
    ]);
    expect(steps.map((step) => step.open)).toEqual([null, null, "other", null]);
    expect(steps[0]?.wakeAt).toBe(1000 + SPRING_LOAD_MS);
    expect(steps[1]?.wakeAt).toBe(1000 + SPRING_LOAD_MS);
    expect(steps[2]?.wakeAt).toBeNull();
    expect(steps[3]?.wakeAt).toBeNull();
  });

  it("opens nothing when the finger leaves the tab before the time, and counts again on return", () => {
    const steps = run([
      [0, tab("other")],
      [SPRING_LOAD_MS - 100, row],
      [SPRING_LOAD_MS + 50, row],
      [SPRING_LOAD_MS + 100, tab("other")],
      [2 * SPRING_LOAD_MS, tab("other")],
      [2 * SPRING_LOAD_MS + 100, tab("other")],
    ]);
    expect(steps.map((step) => step.open)).toEqual([null, null, null, null, null, "other"]);
    expect(steps[1]?.wakeAt).toBeNull();
    expect(steps[3]?.wakeAt).toBe(2 * SPRING_LOAD_MS + 100);
  });

  it("restarts the count when the finger goes from one tab to another", () => {
    const steps = run([
      [0, tab("a")],
      [SPRING_LOAD_MS - 1, tab("b")],
      [SPRING_LOAD_MS + 1, tab("b")],
      [2 * SPRING_LOAD_MS - 1, tab("b")],
    ]);
    expect(steps.map((step) => step.open)).toEqual([null, null, null, "b"]);
  });

  it("never opens the tab shown now", () => {
    const steps = run([
      [0, tab("shown")],
      [SPRING_LOAD_MS * 3, tab("shown")],
    ]);
    expect(steps.map((step) => [step.open, step.wakeAt])).toEqual([
      [null, null],
      [null, null],
    ]);
  });

  it("opens again after leaving a tab that opened and coming back", () => {
    const steps = run([
      [0, tab("other")],
      [SPRING_LOAD_MS, tab("other")],
      [SPRING_LOAD_MS + 10, null],
      [SPRING_LOAD_MS + 20, tab("other")],
      [2 * SPRING_LOAD_MS + 20, tab("other")],
    ]);
    expect(steps.map((step) => step.open)).toEqual([null, "other", null, null, "other"]);
  });

  it("springs nothing open for the mouse", () => {
    const steps = run(
      [
        [0, tab("other")],
        [SPRING_LOAD_MS * 2, tab("other")],
      ],
      { pointer: "mouse" },
    );
    expect(steps.map((step) => [step.open, step.wakeAt])).toEqual([
      [null, null],
      [null, null],
    ]);
  });
});
