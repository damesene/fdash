// @vitest-environment happy-dom
import { USER_SETTINGS_DEFAULTS, type UserSettingsDto } from "@fdash-app/contracts";
import {
  type CoreClient,
  DEFAULT_DEVICE_STATE,
  type DeviceStateStore,
  encodeDeviceState,
} from "@fdash-app/web-core";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakePlatform } from "../../test-support/fake-platform.ts";
import { renderHookWithApp } from "../../test-support/render.tsx";
import { useSaveSettings } from "../settings/use-settings.ts";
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

function memoryStore(stored?: unknown): DeviceStateStore & { saved: unknown[] } {
  const saved: unknown[] = [];
  return {
    saved,
    load: () => stored,
    save: (settings) => void saved.push(settings),
    areSettingsTakenOver: () => true,
    rememberSettingsTakenOver: () => undefined,
  };
}

/** A core with the user's settings; `sent` are the changes it got. */
function coreWith(chosen: Partial<UserSettingsDto> = {}) {
  let stored = { revision: 1, settings: { ...USER_SETTINGS_DEFAULTS, ...chosen }, sets: { phone: {} } };
  const sent: unknown[] = [];
  const client = {
    getSettings: async () => ({ ok: true, value: stored }),
    updateSettings: async ({ body }: { readonly body: Partial<UserSettingsDto> }) => {
      sent.push(body);
      stored = { ...stored, revision: stored.revision + 1, settings: { ...stored.settings, ...body } };
      return { ok: true, value: stored };
    },
  } as unknown as CoreClient;
  return { client, sent };
}

/** The layout, and saving a setting it follows. */
function useLayoutAndSave(...[store, platform]: Parameters<typeof useLayout>) {
  return { ...useLayout(store, platform), save: useSaveSettings() };
}

describe("useLayout", () => {
  it("measures the shell and keeps the layout inside the hysteresis band (860 to 940)", () => {
    const { platform } = fakePlatform();
    const { result } = renderHookWithApp(() => useLayoutAndSave(memoryStore(), platform), coreWith().client);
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

  it("follows the user's layout, as stored and at once when it is changed", async () => {
    const { platform } = fakePlatform();
    const store = memoryStore();
    const { client, sent } = coreWith({ layout: "single" });
    const { result } = renderHookWithApp(() => useLayoutAndSave(store, platform), client);
    const { element } = shell(1400);
    act(() => result.current.measure(element));
    await waitFor(() => expect(result.current.layout).toBe("single"));
    act(() => result.current.save({ layout: "auto" }));
    await waitFor(() => expect(result.current.layout).toBe("dual"));
    await waitFor(() => expect(sent).toEqual([{ layout: "auto" }]));
    expect(store.saved).toEqual([]);
  });

  it("keeps the splitter on this device and tells the core nothing of it", () => {
    const { platform } = fakePlatform();
    const store = memoryStore(encodeDeviceState({ ...DEFAULT_DEVICE_STATE, split: 40 }));
    const { client, sent } = coreWith();
    const { result } = renderHookWithApp(() => useLayoutAndSave(store, platform), client);
    expect(result.current.state.split).toBe(40);
    act(() => result.current.saveState({ ...result.current.state, split: 60 }));
    expect(result.current.state.split).toBe(60);
    expect(store.saved).toEqual([encodeDeviceState({ ...DEFAULT_DEVICE_STATE, split: 60 })]);
    expect(sent).toEqual([]);
  });

  it("follows the primary pointer as it changes (W-14), unless the input is overridden", async () => {
    const fake = fakePlatform();
    const { result } = renderHookWithApp(
      () => useLayoutAndSave(memoryStore(), fake.platform),
      coreWith().client,
    );
    expect(result.current.input).toBe("fine");
    act(() => fake.setCoarse(true));
    expect(result.current.input).toBe("coarse");
    act(() => result.current.save({ input: "mouse" }));
    await waitFor(() => expect(result.current.input).toBe("fine"));
  });
});
