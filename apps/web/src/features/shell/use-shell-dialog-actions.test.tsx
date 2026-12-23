// @vitest-environment happy-dom
import type { UserSettingsDto } from "@fdash-app/contracts";
import { DEFAULT_DEVICE_SETTINGS } from "@fdash-app/web-core";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { TFunction } from "i18next";
import { afterEach, describe, expect, it } from "vitest";
import type { SettingsDraft } from "../settings/settings-draft.ts";
import { useShellDialogActions } from "./use-shell-dialog-actions.ts";

afterEach(cleanup);

type Options = Parameters<typeof useShellDialogActions>[0];

const shown: UserSettingsDto = {
  theme: "system",
  dateFormat: "locale",
  sizeFormat: "binary",
  keymap: {},
  defaultConflictPolicy: "ask",
  newTabLocation: "current",
  defaultViewMode: "details",
  defaultSort: { key: "name", dir: "asc" },
  showHidden: false,
  actionBar: { browsing: [], selection: [] },
  defaultViewers: {},
};
const draft: SettingsDraft = {
  shown,
  theme: "dark",
  dateFormat: "iso",
  sizeFormat: "binary",
  showHidden: true,
  device: { ...DEFAULT_DEVICE_SETTINGS, layout: "single" },
};

function setup() {
  const options = {
    t: ((key: string) => key) as unknown as TFunction,
    // A save that succeeds at once.
    save: {
      mutate: (_patch: unknown, callbacks: { onSuccess: (result: { outcome: string }) => void }) =>
        callbacks.onSuccess({ outcome: "saved" }),
    } as unknown as Options["save"],
    saveDeviceSettings: () => undefined,
    setNotice: () => undefined,
    platform: { pickFiles: async () => [], desktopVersion: undefined },
  } satisfies Options;
  return renderHook(() => useShellDialogActions(options));
}

describe("useShellDialogActions: pages opened from Settings (M4-10)", () => {
  it("brings Settings back with its unsaved edits when the shortcuts page is cancelled", () => {
    const { result } = setup();
    act(() => result.current.openSettings());
    act(() => result.current.openShortcuts(draft));
    expect(result.current.settingsOpen).toBe(false);
    expect(result.current.shortcutsOpen).toBe(true);
    act(() => result.current.closeShortcuts());
    expect(result.current.shortcutsOpen).toBe(false);
    expect(result.current.settingsOpen).toBe(true);
    expect(result.current.settingsDraft).toBe(draft);
  });

  it("brings Settings back with its edits after the action bar page saved", () => {
    const { result } = setup();
    act(() => result.current.openSettings());
    act(() => result.current.openActionBar(draft));
    act(() => result.current.saveActionBar({ browsing: ["folder.create"], selection: [] }));
    expect(result.current.actionBarOpen).toBe(false);
    expect(result.current.settingsOpen).toBe(true);
    expect(result.current.settingsDraft).toBe(draft);
  });

  it("forgets the edits when Settings closes, and opens fresh next time", () => {
    const { result } = setup();
    act(() => result.current.openSettings());
    act(() => result.current.openShortcuts(draft));
    act(() => result.current.closeShortcuts());
    act(() => result.current.closeSettings());
    expect(result.current.settingsDraft).toBeNull();
    act(() => result.current.openShortcuts(draft));
    act(() => result.current.openSettings());
    expect(result.current.settingsDraft).toBeNull();
  });
});
