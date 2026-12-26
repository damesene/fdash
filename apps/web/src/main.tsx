import { StrictMode, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/app.tsx";
import { createI18n } from "./i18n/i18n.ts";
import { appEnvironment } from "./infrastructure/app-environment.ts";
import { browserDragEnvironment } from "./infrastructure/browser-drag-environment.ts";
import { browserWindowHost } from "./infrastructure/browser-windows.ts";
import { reloadOnMissingChunks } from "./infrastructure/chunk-reload.ts";
import { localDeviceSettings } from "./infrastructure/local-device-settings.ts";
import { localSettingsCopy } from "./infrastructure/local-settings-copy.ts";
import { localWorkspaceLayout } from "./infrastructure/local-workspace-layout.ts";
import { sessionStore } from "./infrastructure/session-storage.ts";
import { applyStartTheme } from "./infrastructure/start-theme.ts";
import { watchServerVersions } from "./infrastructure/version-watcher.ts";
import "@fdash-app/ui-kit/theme.css";

// Transitional: removed when every component is migrated to ui-kit primitives (docs/progress/m4-plan.md item 10).

const container = document.getElementById("root");
if (container === null) {
  throw new Error("Missing #root element");
}

/** Whether a newer build is running on the server (the UI offers a reload). */
let reloadSuggested = false;
const reloadListeners = new Set<() => void>();
const reload = () => window.location.reload();

const storage = sessionStore();
reloadOnMissingChunks(storage);

// The browser or the desktop app: chosen once, here (`appEnvironment`).
const { client, platform } = appEnvironment();
const settingsCopy = localSettingsCopy();
applyStartTheme(settingsCopy, platform.deviceScreen());
watchServerVersions(client, {
  reload,
  storage,
  onReloadSuggested: () => {
    reloadSuggested = true;
    for (const listener of reloadListeners) listener();
  },
});

function Root() {
  const suggested = useSyncExternalStore(
    (listener) => {
      reloadListeners.add(listener);
      return () => reloadListeners.delete(listener);
    },
    () => reloadSuggested,
  );
  return (
    <App
      client={client}
      platform={platform}
      dragEnvironment={browserDragEnvironment}
      windows={windows}
      deviceSettings={deviceSettings}
      settingsCopy={settingsCopy}
      workspaceLayout={workspaceLayout}
      i18n={i18n}
      reloadSuggested={suggested}
      onReload={reload}
    />
  );
}

const i18n = createI18n();
const deviceSettings = localDeviceSettings();
const windows = browserWindowHost();
const workspaceLayout = localWorkspaceLayout();
createRoot(container).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
