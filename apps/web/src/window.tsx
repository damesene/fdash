import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { DetachedApp } from "./app/detached-app.tsx";
import { createI18n } from "./i18n/i18n.ts";
import { appEnvironment } from "./infrastructure/app-environment.ts";
import { appRoot } from "./infrastructure/app-root.ts";
import { browserWindowOwnerLink } from "./infrastructure/browser-windows.ts";
import { reloadOnMissingChunks } from "./infrastructure/chunk-reload.ts";
import { localDeviceSettings } from "./infrastructure/local-device-settings.ts";
import { localSettingsCopy } from "./infrastructure/local-settings-copy.ts";
import { sessionStore } from "./infrastructure/session-storage.ts";
import { applyStartTheme } from "./infrastructure/start-theme.ts";
import "@fdash-app/ui-kit/theme.css";

/** The entry of `window.html`: one tab in a window of its own (ADR-0038). A reload gets the tab again. */
reloadOnMissingChunks(sessionStore());
const { client, platform } = appEnvironment();
const settingsCopy = localSettingsCopy();
applyStartTheme(settingsCopy, platform.deviceScreen());
createRoot(appRoot()).render(
  <StrictMode>
    <DetachedApp
      client={client}
      platform={platform}
      deviceSettings={localDeviceSettings()}
      settingsCopy={settingsCopy}
      link={browserWindowOwnerLink()}
      i18n={createI18n()}
    />
  </StrictMode>,
);
