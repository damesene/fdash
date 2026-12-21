import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  DIRECTION_LOCK_DISTANCE_PX,
  EDGE_EXCLUSION_PX,
  LEFT_EDGE_SWIPE_PX,
  LONG_PRESS_MS,
  LONG_PRESS_SLOP_PX,
  MIN_TOUCH_TARGET_PX,
  PULL_TO_REFRESH_PX,
  VERTICAL_ANGLE_DEG,
} from "./gesture-constants.ts";
import {
  canSwipeTabs,
  endGesture,
  type GestureState,
  isVertical,
  moveGesture,
  type PointerKind,
  pullState,
  startGesture,
  tickGesture,
} from "./gesture-tracker.ts";

const WIDTH = 400;

function sample(x: number, y: number, time: number, pointerType: PointerKind = "touch") {
  return { pointerType, x, y, time, viewportWidth: WIDTH };
}

function track(
  points: readonly (readonly [number, number, number])[],
  options = { listAtTop: false },
): GestureState {
  const [first, ...rest] = points;
  if (first === undefined) throw new Error("no points");
  return rest.reduce(
    (state, [x, y, time]) => moveGesture(state, sample(x, y, time)),
    startGesture(sample(...first), options),
  );
}

describe("gesture constants", () => {
  it("match brief 11.7", () => {
    expect(DIRECTION_LOCK_DISTANCE_PX).toBe(10);
    expect(VERTICAL_ANGLE_DEG).toBe(30);
    expect(EDGE_EXCLUSION_PX).toBe(20);
    expect(LONG_PRESS_MS).toBe(450);
    expect(MIN_TOUCH_TARGET_PX).toBe(44);
    expect(LONG_PRESS_SLOP_PX).toBeLessThan(DIRECTION_LOCK_DISTANCE_PX);
    expect(PULL_TO_REFRESH_PX).toBeGreaterThan(DIRECTION_LOCK_DISTANCE_PX);
  });
});

describe("direction lock", () => {
  it("stays undecided below 10 px and decides at 10 px", () => {
    expect(
      track([
        [100, 100, 0],
        [109, 100, 10],
      ]).phase,
    ).toBe("undecided");
    expect(
      track([
        [100, 100, 0],
        [110, 100, 10],
      ]).phase,
    ).toBe("horizontal");
    expect(
      track([
        [100, 100, 0],
        [100, 110, 10],
      ]).phase,
    ).toBe("vertical");
  });

  it("treats more than 30 degrees from horizontal as vertical", () => {
    expect(isVertical(100, 57)).toBe(false); // about 29.7 degrees
    expect(isVertical(100, 58)).toBe(true); // about 30.1 degrees
    expect(isVertical(-100, -58)).toBe(true);
  });

  it("keeps the locked direction until the finger lifts", async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.integer({ min: -300, max: 300 }), fc.integer({ min: -300, max: 300 })), {
          maxLength: 20,
        }),
        (moves) => {
          let state = track([
            [200, 300, 0],
            [200, 320, 10],
          ]);
          expect(state.phase).toBe("vertical");
          moves.forEach(([dx, dy], index) => {
            state = moveGesture(state, sample(200 + dx, 300 + dy, 20 + index));
            expect(state.phase).toBe("vertical");
          });
        },
      ),
    );
  });
});

describe("edge exclusion", () => {
  it("leaves touches starting within 20 px of the right edge to the system", () => {
    for (const x of [WIDTH - 19, WIDTH]) {
      const state = track([
        [x, 100, 0],
        [x - 50, 100, 10],
      ]);
      expect(state.phase).toBe("edgeExcluded");
      expect(endGesture(tickGesture(state, 1000))).toBe("ignored");
    }
    expect(
      track([
        [WIDTH - 20, 100, 0],
        [WIDTH - 70, 100, 10],
      ]).phase,
    ).toBe("horizontal");
  });

  it("does not apply to a mouse", () => {
    const state = moveGesture(
      startGesture(sample(WIDTH - 2, 100, 0, "mouse"), { listAtTop: false }),
      sample(WIDTH - 60, 100, 10, "mouse"),
    );
    expect(state.phase).toBe("horizontal");
  });
});

describe("left edge zone (owner decision 2026-12-21)", () => {
  it("is 20 px wide", () => {
    expect(LEFT_EDGE_SWIPE_PX).toBe(20);
  });

  it("marks a finger starting within it; outside it, at 20 px, is an ordinary start", () => {
    for (const x of [0, 10, 19])
      expect(startGesture(sample(x, 100, 0), { listAtTop: false }).fromLeftEdge).toBe(true);
    expect(startGesture(sample(20, 100, 0), { listAtTop: false }).fromLeftEdge).toBe(false);
    expect(startGesture(sample(200, 100, 0), { listAtTop: false }).fromLeftEdge).toBe(false);
    expect(startGesture(sample(5, 100, 0, "mouse"), { listAtTop: false }).fromLeftEdge).toBe(false);
  });

  it("swipes horizontally in either direction from it", () => {
    const right = track([
      [10, 100, 0],
      [60, 100, 10],
    ]);
    expect(right).toMatchObject({ phase: "horizontal", fromLeftEdge: true });
    expect(endGesture(right)).toBe("swipe");
    const left = track([
      [15, 100, 0],
      [2, 100, 10],
    ]);
    expect(left).toMatchObject({ phase: "horizontal", fromLeftEdge: true });
  });

  it("scrolls vertically from it, taps and long-presses in it as elsewhere", () => {
    const scroll = track([
      [10, 300, 0],
      [12, 200, 10],
    ]);
    expect(scroll).toMatchObject({ phase: "vertical", fromLeftEdge: true });
    expect(endGesture(scroll)).toBe("scroll");
    const tap = track([
      [10, 100, 0],
      [12, 101, 50],
    ]);
    expect(endGesture(tap)).toBe("tap");
    const held = tickGesture(startGesture(sample(10, 100, 0), { listAtTop: false }), LONG_PRESS_MS);
    expect(endGesture(held)).toBe("longPress");
  });
});

describe("long-press", () => {
  it("fires after 450 ms when the finger stays still", () => {
    const start = startGesture(sample(100, 100, 0), { listAtTop: false });
    expect(tickGesture(start, LONG_PRESS_MS - 1).phase).toBe("undecided");
    const held = tickGesture(start, LONG_PRESS_MS);
    expect(held.phase).toBe("longPress");
    expect(endGesture(held)).toBe("longPress");
  });

  it("tolerates a small wobble but not a movement beyond the slop", () => {
    const wobble = track([
      [100, 100, 0],
      [100 + LONG_PRESS_SLOP_PX, 100, 100],
    ]);
    expect(tickGesture(wobble, LONG_PRESS_MS).phase).toBe("longPress");
    const moved = track([
      [100, 100, 0],
      [100 + LONG_PRESS_SLOP_PX + 1, 100, 100],
    ]);
    expect(tickGesture(moved, LONG_PRESS_MS).phase).toBe("undecided");
    expect(endGesture(moved)).toBe("tap");
  });

  it("counts a late timer: a move after 450 ms of stillness is a drag of the pressed item", () => {
    const state = track([
      [100, 100, 0],
      [100, 160, LONG_PRESS_MS + 50],
    ]);
    expect(state.phase).toBe("longPress");
    expect(state.dragging).toBe(true);
    expect(endGesture(state)).toBe("drag");
  });

  it("a quick release is a tap", () => {
    expect(
      endGesture(
        track([
          [100, 100, 0],
          [102, 101, 80],
        ]),
      ),
    ).toBe("tap");
  });
});

describe("pull to refresh", () => {
  it("arms when pulled far enough down at the top of the list", () => {
    const top = { listAtTop: true };
    expect(
      pullState(
        track(
          [
            [100, 100, 0],
            [100, 130, 10],
          ],
          top,
        ),
      ),
    ).toBe("pulling");
    const armed = track(
      [
        [100, 100, 0],
        [100, 100 + PULL_TO_REFRESH_PX, 10],
      ],
      top,
    );
    expect(pullState(armed)).toBe("armed");
    expect(endGesture(armed)).toBe("refresh");
  });

  it("does nothing when scrolled down, pushed up or swiped sideways", () => {
    expect(
      endGesture(
        track([
          [100, 100, 0],
          [100, 300, 10],
        ]),
      ),
    ).toBe("scroll");
    expect(
      endGesture(
        track(
          [
            [100, 300, 0],
            [100, 100, 10],
          ],
          { listAtTop: true },
        ),
      ),
    ).toBe("scroll");
    expect(
      endGesture(
        track(
          [
            [100, 100, 0],
            [300, 120, 10],
          ],
          { listAtTop: true },
        ),
      ),
    ).toBe("swipe");
  });
});

describe("tab swiping in selection mode", () => {
  it("is off in selection mode", () => {
    expect(canSwipeTabs({ selectionMode: false, dragging: false })).toBe(true);
    expect(canSwipeTabs({ selectionMode: true, dragging: false })).toBe(false);
    expect(canSwipeTabs({ selectionMode: false, dragging: true })).toBe(false);
  });

  it("never sees a swipe while a long-pressed selection is dragged", () => {
    const state = track([
      [100, 100, 0],
      [100, 100, LONG_PRESS_MS],
      [300, 110, LONG_PRESS_MS + 100],
    ]);
    expect(state.phase).toBe("longPress");
    expect(endGesture(state)).toBe("drag");
  });
});
