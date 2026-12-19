import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/app.tsx";
import { HttpCoreClient } from "./infrastructure/http-core-client.ts";
import "./styles.css";

const container = document.getElementById("root");
if (container === null) {
  throw new Error("Missing #root element");
}
createRoot(container).render(
  <StrictMode>
    <App client={new HttpCoreClient()} />
  </StrictMode>,
);
