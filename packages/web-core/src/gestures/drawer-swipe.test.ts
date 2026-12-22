import { describe, expect, it } from "vitest";
import { ENABLED_MODULES } from "../modules/registry.ts";
import { drawerOpenAfterSwipe, drawerShown, swipeOpensDrawer } from "./drawer-swipe.ts";
import { PAGE_FLICK_PX_PER_MS, PAGE_TURN_FRACTION } from "./gesture-constants.ts";

const WIDTH = 340;
const far = WIDTH * PAGE_TURN_FRACTION + 1;
const flick = PAGE_FLICK_PX_PER_MS + 0.1;

describe("swipeOpensDrawer", () => {
  it("opens the drawer by a swipe to the right on the first tab, with or without modules", () => {
    expect(swipeOpensDrawer({ current: 0, fromLeftEdge: false, dx: 12 }, [])).toBe(true);
    expect(swipeOpensDrawer({ current: 0, fromLeftEdge: true, dx: 12 }, [])).toBe(true);
  });

  it("turns pages on any other tab unless a module claims the swipe", () => {
    expect(swipeOpensDrawer({ current: 2, fromLeftEdge: true, dx: 12 }, [])).toBe(false);
    const edge = ({ fromLeftEdge }: { readonly fromLeftEdge: boolean }) => fromLeftEdge;
    expect(swipeOpensDrawer({ current: 2, fromLeftEdge: true, dx: 12 }, [edge])).toBe(true);
    expect(swipeOpensDrawer({ current: 2, fromLeftEdge: false, dx: 12 }, [edge])).toBe(false);
  });

  it("never opens it by a swipe to the left", () => {
    const always = () => true;
    expect(swipeOpensDrawer({ current: 0, fromLeftEdge: true, dx: -12 }, [always])).toBe(false);
    expect(swipeOpensDrawer({ current: 3, fromLeftEdge: true, dx: 0 }, [always])).toBe(false);
  });

  it("asks the enabled modules by default", () => {
    const swipe = { current: 2, fromLeftEdge: true, dx: 12 };
    const claimed = ENABLED_MODULES.drawerSwipes.some((claims) => claims(swipe));
    expect(swipeOpensDrawer(swipe)).toBe(claimed);
  });
});

describe("drawerShown", () => {
  it("follows the finger from the closed or open rest and stays within the drawer", () => {
    expect(drawerShown({ open: false, dx: 100, width: WIDTH })).toBe(100);
    expect(drawerShown({ open: false, dx: -40, width: WIDTH })).toBe(0);
    expect(drawerShown({ open: false, dx: 900, width: WIDTH })).toBe(WIDTH);
    expect(drawerShown({ open: true, dx: -100, width: WIDTH })).toBe(WIDTH - 100);
    expect(drawerShown({ open: true, dx: 50, width: WIDTH })).toBe(WIDTH);
  });
});

describe("drawerOpenAfterSwipe", () => {
  const after = (open: boolean, dx: number, velocity = 0) =>
    drawerOpenAfterSwipe({ open, dx, velocity, width: WIDTH });

  it("opens past a quarter of its width or by a flick, else springs back closed", () => {
    expect(after(false, far)).toBe(true);
    expect(after(false, far - 2)).toBe(false);
    expect(after(false, 20, flick)).toBe(true);
    expect(after(false, far, -flick)).toBe(false); // the finger changed its mind
  });

  it("closes past a quarter to the left or by a flick, else springs back open", () => {
    expect(after(true, -far)).toBe(false);
    expect(after(true, -far + 2)).toBe(true);
    expect(after(true, -20, -flick)).toBe(false);
    expect(after(true, far)).toBe(true);
  });
});
