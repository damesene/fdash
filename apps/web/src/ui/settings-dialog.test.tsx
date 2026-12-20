// @vitest-environment happy-dom
import type { UserSettingsDto } from "@fdash/contracts";
import { DEFAULT_DEVICE_SETTINGS } from "@fdash/web-core";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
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
});
