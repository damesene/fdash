import { StrictMode, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/app.tsx";
import { createI18n } from "./i18n/i18n.ts";
import { browserDragEnvironment } from "./infrastructure/browser-drag-environment.ts";
import { browserPlatform } from "./infrastructure/browser-platform.ts";
import { reloadOnMissingChunks } from "./infrastructure/chunk-reload.ts";
import { HttpCoreClient } from "./infrastructure/http-core-client.ts";
import { localDeviceSettings } from "./infrastructure/local-device-settings.ts";
import { localWorkspaceLayout } from "./infrastructure/local-workspace-layout.ts";
import { registerServiceWorker } from "./infrastructure/service-worker-registration.ts";
import { sessionStore } from "./infrastructure/session-storage.ts";
import { watchServerVersions } from "./infrastructure/version-watcher.ts";
import { BrowserEventStream, eventsUrl } from "./infrastructure/ws-event-stream.ts";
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
registerServiceWorker();

/** Where the core's API lives: the page's own origin (HTTP and WebSocket alike). */
const baseUrl = "";
const events = new BrowserEventStream({ url: eventsUrl(window.location.href, baseUrl) });
const client = new HttpCoreClient({ baseUrl, events });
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
      platform={browserPlatform}
      dragEnvironment={browserDragEnvironment}
      deviceSettings={deviceSettings}
      workspaceLayout={workspaceLayout}
      i18n={i18n}
      reloadSuggested={suggested}
      onReload={reload}
    />
  );
}

const i18n = createI18n();
const deviceSettings = localDeviceSettings();
const workspaceLayout = localWorkspaceLayout();
createRoot(container).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
