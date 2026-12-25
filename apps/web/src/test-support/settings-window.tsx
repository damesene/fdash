import type { UserSettingsDto } from "@fdash-app/contracts";
import {
  type CoreClient,
  DEFAULT_ACTION_BAR_ORDER,
  DEFAULT_DEVICE_SETTINGS,
  type DeviceSettings,
} from "@fdash-app/web-core";
import { fireEvent, screen, within } from "@testing-library/react";
import { useState } from "react";
import { createFormatters } from "../features/panel/format.ts";
import { DEFAULT_SETTINGS, useSettings } from "../features/settings/use-settings.ts";
import type { PluginsPageModules } from "../ui/settings/plugins-page.tsx";
import { SettingsWindow, type SettingsWindowProps } from "../ui/settings/settings-window.tsx";
import { renderWithApp } from "./render.tsx";

/** The plugins page without any module. */
export const NO_PLUGIN_MODULES: PluginsPageModules = {
  pluginsTabs: () => [],
  pluginsSubtitles: () => null,
  pluginsHeadings: () => null,
  pluginsWatches: () => null,
  installedPlugin: () => ({}),
};

type Options = Partial<Omit<SettingsWindowProps, "modules">> & {
  readonly modules?: PluginsPageModules;
};

/** The window with the settings as the app has them: those of the user from the core, those of the device kept here. */
function Host(props: Options) {
  const [device, setDevice] = useState<DeviceSettings>(props.deviceSettings ?? DEFAULT_DEVICE_SETTINGS);
  const user = useSettings().data?.settings ?? props.settings ?? DEFAULT_SETTINGS;
  return (
    <SettingsWindow
      onClose={() => undefined}
      commands={[]}
      keymap={{ chordsOf: () => [] }}
      actionBar={{
        order: DEFAULT_ACTION_BAR_ORDER,
        slots: { browsing: 6, selection: 4 },
        hasDraft: false,
        titleOf: (id) => id,
        iconOf: () => "command",
        pluginCommandIds: [],
        registered: () => true,
      }}
      input="fine"
      roots={[]}
      pickFolder={async () => null}
      pickFiles={async () => []}
      notify={() => undefined}
      formats={createFormatters({ sizeFormat: "binary", dateFormat: "iso" })}
      {...props}
      settings={user}
      deviceSettings={device}
      onDeviceSettings={(next) => {
        setDevice(next);
        props.onDeviceSettings?.(next);
      }}
      modules={{ ...NO_PLUGIN_MODULES, fileTypesSections: () => null, ...props.modules }}
    />
  );
}

/** Opens the settings in the app's providers, on a core that answers with `client` and these settings of the user. */
export function showSettings(client: Partial<CoreClient> = {}, options: Options = {}) {
  const settings: UserSettingsDto = options.settings ?? DEFAULT_SETTINGS;
  const rendered = renderWithApp(<Host {...options} />, {
    getSettings: async () => ({ ok: true, value: { revision: 1, settings, sets: { phone: {} } } }),
    listPlugins: async () => ({ ok: true, value: { plugins: [], restartRequired: false } }),
    health: async () => ({ ok: false, error: { kind: "network", message: "" } }),
    getRestartState: async () => ({
      ok: true,
      value: { status: "idle", pendingChanges: false, runningJobs: 0, startId: "s1" },
    }),
    ...client,
  });
  const dialog = () => screen.getByRole("dialog", { name: "Settings" });
  return {
    ...rendered,
    dialog,
    /** Shows a category. */
    go: (category: string) =>
      fireEvent.click(
        within(within(dialog()).getByRole("navigation", { name: "Categories" })).getByRole("button", {
          name: category,
        }),
      ),
    search: (text: string) =>
      fireEvent.change(within(dialog()).getByRole("searchbox", { name: "Search settings" }), {
        target: { value: text },
      }),
  };
}
