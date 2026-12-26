import type { UserSettingsDto, UserSettingsSetDto } from "@fdash-app/contracts";
import type { CoreClient, DeviceKind } from "@fdash-app/web-core";
import { fireEvent, screen, within } from "@testing-library/react";
import { createFormatters } from "../features/panel/format.ts";
import { DeviceKindProvider } from "../features/settings/device-kind-context.tsx";
import { DEFAULT_SETTINGS } from "../features/settings/use-settings.ts";
import type { PluginsPageModules } from "../ui/settings/plugins-page.tsx";
import { SettingsWindow, type SettingsWindowProps } from "../ui/settings/settings-window.tsx";
import { renderWithApp } from "./render.tsx";

/** The plugins page without any module. */
const NO_PLUGIN_MODULES: PluginsPageModules = {
  pluginsTabs: () => [],
  pluginsSubtitles: () => null,
  pluginsHeadings: () => null,
  pluginsWatches: () => null,
  installedPlugin: () => ({}),
};

type Options = Partial<Omit<SettingsWindowProps, "modules">> & {
  readonly modules?: Partial<SettingsWindowProps["modules"]>;
};

interface Stored {
  readonly settings?: UserSettingsDto;
  /** What the phone has of its own. */
  readonly phone?: UserSettingsSetDto;
  readonly kind?: DeviceKind;
}

/** The window with what the app gives it. */
function Host(props: Options) {
  return (
    <SettingsWindow
      onClose={() => undefined}
      commands={[]}
      keymap={{ chordsOf: () => [] }}
      actionBar={{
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
      modules={{ ...NO_PLUGIN_MODULES, fileTypesSections: () => null, ...props.modules }}
    />
  );
}

/** Opens the settings in the app's providers, on a core that answers with `client` and these settings of the user. */
export function showSettings(
  client: Partial<CoreClient> = {},
  { settings = DEFAULT_SETTINGS, phone = {}, kind = "computer", ...options }: Options & Stored = {},
) {
  const screenOf = { touch: kind === "phone", width: 390, height: 844 };
  const platform = { deviceScreen: () => screenOf, onDeviceScreenChange: () => () => undefined };
  const rendered = renderWithApp(
    <DeviceKindProvider platform={platform}>
      <Host {...options} />
    </DeviceKindProvider>,
    {
      getSettings: async () => ({ ok: true, value: { revision: 1, settings, sets: { phone } } }),
      listPlugins: async () => ({ ok: true, value: { plugins: [], restartRequired: false } }),
      health: async () => ({ ok: false, error: { kind: "network", message: "" } }),
      getRestartState: async () => ({
        ok: true,
        value: { status: "idle", pendingChanges: false, runningJobs: 0, startId: "s1" },
      }),
      ...client,
    },
  );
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
