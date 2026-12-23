// @vitest-environment happy-dom
import { PULL_TO_REFRESH_PX, pullProgressAt } from "@fdash-app/web-core";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MIN_SPIN_MS, usePullToRefresh } from "./use-pull-to-refresh.ts";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("usePullToRefresh", () => {
  it("follows the pull, then spins from release until the request has run", () => {
    vi.useFakeTimers();
    const refresh = vi.fn();
    const { result, rerender } = renderHook(({ fetching }) => usePullToRefresh(fetching, refresh), {
      initialProps: { fetching: false },
    });
    act(() => result.current.onPull(pullProgressAt(PULL_TO_REFRESH_PX / 2)));
    expect(result.current.indicator.phase).toBe("pulling");
    act(() => result.current.onPull(pullProgressAt(PULL_TO_REFRESH_PX)));
    expect(result.current.indicator.phase).toBe("armed");
    act(() => {
      result.current.onPull(null);
      result.current.onRefresh();
    });
    expect(refresh).toHaveBeenCalledOnce();
    expect(result.current.indicator.phase).toBe("refreshing");
    // The spin goes on from the turn the finger gave it: letting go makes nothing jump.
    expect(result.current.indicator.rotation).toBe(pullProgressAt(PULL_TO_REFRESH_PX)?.rotation);
    rerender({ fetching: true });
    expect(result.current.indicator.phase).toBe("refreshing");
    act(() => {
      vi.advanceTimersByTime(MIN_SPIN_MS);
    });
    expect(result.current.indicator.phase).toBe("refreshing");
    rerender({ fetching: false });
    expect(result.current.indicator.phase).toBe("idle");
  });

  it("spins at least the minimum time when the request ends at once, so it never twitches", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ fetching }) => usePullToRefresh(fetching, () => undefined), {
      initialProps: { fetching: false },
    });
    act(() => result.current.onRefresh());
    rerender({ fetching: true });
    rerender({ fetching: false });
    expect(result.current.indicator.phase).toBe("refreshing");
    act(() => {
      vi.advanceTimersByTime(MIN_SPIN_MS - 1);
    });
    expect(result.current.indicator.phase).toBe("refreshing");
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.indicator.phase).toBe("idle");
  });

  it("stops spinning when no request starts", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => usePullToRefresh(false, () => undefined));
    act(() => result.current.onRefresh());
    expect(result.current.indicator.phase).toBe("refreshing");
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(result.current.indicator.phase).toBe("idle");
  });

  it("a pull let go below the threshold slides back without refreshing", () => {
    const { result } = renderHook(() => usePullToRefresh(false, () => undefined));
    act(() => result.current.onPull(pullProgressAt(20)));
    act(() => result.current.onPull(null));
    // It keeps its turn while it slides back: letting go makes nothing jump.
    expect(result.current.indicator).toEqual({
      phase: "idle",
      offset: 0,
      rotation: pullProgressAt(20)?.rotation,
    });
  });
});
