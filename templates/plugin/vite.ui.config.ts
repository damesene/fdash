import { pageViteConfig } from "@fdash-app/plugin-sdk/vite";
import { defineConfig } from "vite";

/**
 * Builds the viewer page (`ui/index.html` with its script bundled) into `dist/ui/` (manifest
 * `page`), linked relatively so fdash can serve it from wherever the plugin's files live, with the
 * SDK's page files (`fdash-theme.js`, `fdash-page.css`) next to it.
 */
export default defineConfig(pageViteConfig());
