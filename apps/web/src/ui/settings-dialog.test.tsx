// @vitest-environment happy-dom
import type { UserSettingsDto } from "@fdash-app/contracts";
import { DEFAULT_DEVICE_SETTINGS } from "@fdash-app/web-core";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SettingsDraft } from "../features/settings/settings-draft.ts";
import { renderWithApp } from "../test-support/render.tsx";
import { SettingsDialog } from "./settings-dialog.tsx";

afterEach(cleanup);

const settings: UserSettingsDto = {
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

describe("SettingsDialog, this device (M4)", () => {
  it("saves the device's layout, input and swipe settings without a settings patch", () => {
    const onSave = vi.fn();
    renderWithApp(
      <SettingsDialog
        settings={settings}
        deviceSettings={DEFAULT_DEVICE_SETTINGS}
        saving={false}
        onSave={onSave}
        onClose={() => undefined}
        onOpenShortcuts={() => undefined}
        onOpenActionBar={() => undefined}
        onOpenPlugins={() => undefined}
        onOpenFileTypes={() => undefined}
      />,
    );
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toHaveProperty("disabled", true);
    const device = screen.getByRole("group", { name: "This device" });
    fireEvent.change(within(device).getByRole("combobox", { name: "Layout" }), {
      target: { value: "single" },
    });
    fireEvent.change(within(device).getByRole("combobox", { name: "Input" }), { target: { value: "touch" } });
    expect(save).toHaveProperty("disabled", false);
    fireEvent.click(save);
    expect(onSave).toHaveBeenCalledWith({}, { ...DEFAULT_DEVICE_SETTINGS, layout: "single", input: "touch" });
  });

  it("offers the Right button only in the Total Commander mouse mode and saves it", () => {
    const onSave = vi.fn();
    renderWithApp(
      <SettingsDialog
        settings={settings}
        deviceSettings={DEFAULT_DEVICE_SETTINGS}
        saving={false}
        onSave={onSave}
        onClose={() => undefined}
        onOpenShortcuts={() => undefined}
        onOpenActionBar={() => undefined}
        onOpenPlugins={() => undefined}
        onOpenFileTypes={() => undefined}
      />,
    );
    const device = screen.getByRole("group", { name: "This device" });
    const rightButton = within(device).getByRole("combobox", { name: "Right button" });
    expect(rightButton).toHaveProperty("value", "marks");
    expect(rightButton).toHaveProperty("disabled", false);
    fireEvent.change(within(device).getByRole("combobox", { name: "Mouse selection" }), {
      target: { value: "standard" },
    });
    expect(rightButton).toHaveProperty("disabled", true);
    fireEvent.change(within(device).getByRole("combobox", { name: "Mouse selection" }), {
      target: { value: "totalCommander" },
    });
    fireEvent.change(rightButton, { target: { value: "menu" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledWith({}, { ...DEFAULT_DEVICE_SETTINGS, rightButton: "menu" });
  });

  it("hands its unsaved edits to the pages it opens and shows them again (M4-10)", () => {
    const onOpenShortcuts = vi.fn<(draft: SettingsDraft) => void>();
    renderWithApp(
      <SettingsDialog
        settings={settings}
        deviceSettings={DEFAULT_DEVICE_SETTINGS}
        saving={false}
        onSave={() => undefined}
        onClose={() => undefined}
        onOpenShortcuts={onOpenShortcuts}
        onOpenActionBar={() => undefined}
        onOpenPlugins={() => undefined}
        onOpenFileTypes={() => undefined}
      />,
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Theme" }), { target: { value: "dark" } });
    fireEvent.click(screen.getByRole("button", { name: /Keyboard shortcuts/ }));
    const draft = onOpenShortcuts.mock.calls[0]?.[0];
    if (draft === undefined) throw new Error("no draft handed over");
    expect(draft).toMatchObject({
      shown: settings,
      user: { ...settings, theme: "dark" },
      device: DEFAULT_DEVICE_SETTINGS,
    });
    cleanup();

    const onSave = vi.fn();
    renderWithApp(
      <SettingsDialog
        settings={{ ...settings, theme: "light" }}
        deviceSettings={DEFAULT_DEVICE_SETTINGS}
        saving={false}
        onSave={onSave}
        onClose={() => undefined}
        onOpenShortcuts={() => undefined}
        onOpenActionBar={() => undefined}
        onOpenPlugins={() => undefined}
        onOpenFileTypes={() => undefined}
        draft={draft}
      />,
    );
    expect(screen.getByRole("combobox", { name: "Theme" })).toHaveProperty("value", "dark");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledWith({ theme: "dark" }, DEFAULT_DEVICE_SETTINGS);
  });
});
