// @vitest-environment happy-dom
import { DEFAULT_DEVICE_SETTINGS, type DeviceSettingsStore, encodeDeviceSettings } from "@fdash-app/web-core";
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakePlatform } from "../../test-support/fake-platform.ts";
import { useLayout } from "./use-layout.ts";

afterEach(cleanup);

/** A rendered element for the hook to watch. */
function renderedElement(): HTMLElement {
  let element: HTMLElement | null = null;
  render(
    <div
      ref={(node) => {
        element = node;
      }}
    />,
  );
  if (element === null) throw new Error("not rendered");
  return element;
}

/** Resize observers of the page; `resize` tells them all. */
const observers = new Set<() => void>();
beforeEach(() => {
  observers.clear();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      readonly #callback: () => void;
      constructor(callback: () => void) {
        this.#callback = callback;
      }
      observe() {
        observers.add(this.#callback);
      }
      disconnect() {
        observers.delete(this.#callback);
      }
    },
  );
  return () => vi.unstubAllGlobals();
});

function shell(width: number) {
  const element = renderedElement();
  let current = width;
  Object.defineProperty(element, "clientWidth", { get: () => current });
  return {
    element,
    resize(next: number) {
      current = next;
      act(() => {
        for (const observer of observers) observer();
      });
    },
  };
}

function memoryStore(stored?: unknown): DeviceSettingsStore & { saved: unknown[] } {
  const saved: unknown[] = [];
  return { saved, load: () => stored, save: (settings) => void saved.push(settings) };
}

describe("useLayout", () => {
  it("measures the shell and keeps the layout inside the hysteresis band (860 to 940)", () => {
    const { platform } = fakePlatform();
    const { result } = renderHook(() => useLayout(memoryStore(), platform));
    expect(result.current.layout).toBeUndefined();
    const { element, resize } = shell(1200);
    act(() => result.current.measure(element));
    expect(result.current.layout).toBe("dual");
    resize(860);
    expect(result.current.layout).toBe("dual");
    resize(859);
    expect(result.current.layout).toBe("single");
    expect(result.current.width).toBe(859);
    resize(940);
    expect(result.current.layout).toBe("single");
    resize(941);
    expect(result.current.layout).toBe("dual");
  });

  it("follows the device's layout override, saved and at once", () => {
    const { platform } = fakePlatform();
    const store = memoryStore(encodeDeviceSettings({ ...DEFAULT_DEVICE_SETTINGS, layout: "single" }));
    const { result } = renderHook(() => useLayout(store, platform));
    const { element } = shell(1400);
    act(() => result.current.measure(element));
    expect(result.current.layout).toBe("single");
    act(() => result.current.saveDeviceSettings({ ...DEFAULT_DEVICE_SETTINGS, layout: "auto" }));
    expect(result.current.layout).toBe("dual");
    expect(store.saved).toEqual([encodeDeviceSettings({ ...DEFAULT_DEVICE_SETTINGS, layout: "auto" })]);
  });

  it("follows the primary pointer as it changes (W-14), unless the input is overridden", () => {
    const fake = fakePlatform();
    const { result } = renderHook(() => useLayout(memoryStore(), fake.platform));
    expect(result.current.input).toBe("fine");
    act(() => fake.setCoarse(true));
    expect(result.current.input).toBe("coarse");
    act(() => result.current.saveDeviceSettings({ ...DEFAULT_DEVICE_SETTINGS, input: "mouse" }));
    expect(result.current.input).toBe("fine");
  });
});
