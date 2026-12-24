// @vitest-environment happy-dom
import { STATUS_INFO_MS } from "@fdash-app/web-core";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useStatusMessages } from "./use-status-messages.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const offline = { kind: "info", text: "Connection lost, reconnecting…" } as const;

describe("useStatusMessages (the clock is injected)", () => {
  it("lets an info message go when the injected clock says so, then shows the standing one", () => {
    let time = 1000;
    const { result } = renderHook(() => useStatusMessages(() => time));
    act(() => result.current.post("Bookmark added."));
    expect(result.current.message([offline])?.text).toBe("Bookmark added.");

    time = 1000 + STATUS_INFO_MS - 1;
    act(() => {
      vi.advanceTimersByTime(STATUS_INFO_MS - 1);
    });
    expect(result.current.message([offline])?.text).toBe("Bookmark added.");
    time = 1000 + STATUS_INFO_MS;
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.message([offline])).toEqual({ ...offline, dismissible: false });
  });

  it("looks again when the timer fires before the injected clock has moved", () => {
    let time = 1000;
    const { result } = renderHook(() => useStatusMessages(() => time));
    act(() => result.current.post("Bookmark added."));
    act(() => {
      vi.advanceTimersByTime(STATUS_INFO_MS);
    });
    expect(result.current.message([])?.text).toBe("Bookmark added.");

    time = 1000 + STATUS_INFO_MS;
    act(() => {
      vi.advanceTimersByTime(STATUS_INFO_MS);
    });
    expect(result.current.message([])).toBeNull();
  });

  it("keeps an error until it is dismissed; a newer message replaces it", () => {
    let time = 0;
    const { result } = renderHook(() => useStatusMessages(() => time));
    act(() => result.current.post("Upload failed.", "error"));
    time = 60_000;
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(result.current.message([])).toEqual({ kind: "error", text: "Upload failed.", dismissible: true });
    act(() => result.current.dismiss());
    expect(result.current.message([])).toBeNull();

    act(() => result.current.post("Upload failed.", "error"));
    act(() => result.current.post("Path copied."));
    expect(result.current.message([])).toEqual({ kind: "info", text: "Path copied.", dismissible: false });
  });
});
