// @vitest-environment happy-dom
import { PAGE_TURN_FRACTION } from "@fdash-app/web-core";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { usePlacesDrawerFinger } from "./drawer-finger.ts";

afterEach(cleanup);

const WIDTH = 340;

/** The hook with a drawer panel `WIDTH` px wide, and the `open` values it asked for. */
function finger(open: boolean) {
  const asked: boolean[] = [];
  const hook = renderHook(() => usePlacesDrawerFinger(open, (next) => asked.push(next)));
  hook.result.current.panelRef({ offsetWidth: WIDTH });
  return { hook, asked, current: () => hook.result.current };
}

describe("usePlacesDrawerFinger", () => {
  it("lets the drawer follow the finger, then opens it past a quarter of its width", () => {
    const { asked, current } = finger(false);
    act(() => current().finger.move(120));
    expect(current().hold.get()).toEqual({ drag: 120 });
    act(() => current().finger.end(WIDTH * PAGE_TURN_FRACTION + 1, 0));
    expect(asked).toEqual([true]);
    expect(current().hold.get().drag).toBeNull();
    expect(current().hold.get().settleMs).toBeGreaterThan(0);
  });

  it("lets a short slow pull spring back without asking to open", () => {
    const { asked, current } = finger(false);
    act(() => current().finger.move(30));
    act(() => current().finger.end(30, 0));
    expect(asked).toEqual([]);
    expect(current().hold.get().drag).toBeNull();
  });

  it("closes an open drawer pushed a quarter to the left", () => {
    const { asked, current } = finger(true);
    act(() => current().finger.move(-200));
    act(() => current().finger.end(-200, 0));
    expect(asked).toEqual([false]);
  });

  it("tells only subscribers of the store about moves, and keeps one controller across renders", () => {
    const { hook, current } = finger(false);
    const first = current();
    let told = 0;
    const stop = first.hold.subscribe(() => {
      told += 1;
    });
    act(() => first.finger.move(10));
    stop();
    act(() => first.finger.move(20));
    expect(told).toBe(1);
    hook.rerender();
    expect(current()).toBe(first);
  });
});
