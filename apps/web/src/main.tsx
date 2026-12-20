import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/app.tsx";
import { HttpCoreClient } from "./infrastructure/http-core-client.ts";
import { watchServerVersions } from "./infrastructure/version-watcher.ts";
import "./styles.css";

const container = document.getElementById("root");
if (container === null) {
  throw new Error("Missing #root element");
}
const client = new HttpCoreClient();
watchServerVersions(client, {
  reload: () => window.location.reload(),
  storage: window.sessionStorage,
  // The reload banner arrives with the desktop UI (M2).
  onReloadSuggested: () => undefined,
});
createRoot(container).render(
  <StrictMode>
    <App client={client} />
  </StrictMode>,
);
