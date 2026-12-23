import { describe, expect, it } from "vitest";
import { swipeOpensDrawer } from "../../gestures/drawer-swipe.ts";
import { ENABLED_MODULES } from "../registry.ts";
import { edgeDrawerSwipe } from "./edge-swipe.ts";

/** Whether a swipe to the right on page `current` pulls in the drawer with only this module on. */
const opens = (current: number, fromLeftEdge: boolean, dx = 12) =>
  swipeOpensDrawer({ current, fromLeftEdge, dx }, [edgeDrawerSwipe]);

describe("the edge swipe", () => {
  it("is a drawer swipe of the pager while the module is on", () => {
    expect(ENABLED_MODULES.drawerSwipes).toContain(edgeDrawerSwipe);
  });

  it("pulls in the drawer from a middle or the last tab when it starts at the left edge", () => {
    expect(opens(2, true)).toBe(true);
    expect(opens(5, true)).toBe(true);
  });

  it("leaves a swipe from inside the screen to turn to the previous tab", () => {
    expect(opens(3, false)).toBe(false);
  });

  it("changes nothing on the first tab, where any swipe to the right pulls in the drawer", () => {
    expect(opens(0, false)).toBe(true);
    expect(swipeOpensDrawer({ current: 0, fromLeftEdge: false, dx: 12 }, [])).toBe(true);
  });

  it("never claims a swipe to the left, which turns to the next page as any swipe does", () => {
    expect(opens(3, true, -12)).toBe(false);
  });
});
