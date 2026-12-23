import { pageViteConfig } from "@fdash-app/plugin-sdk/vite";
import { defineConfig } from "vite";

/**
 * Builds the viewer page (brief 8.7) the way every plugin page is built (the SDK's
 * `pageViteConfig`, ADR-0035), from the SDK's sources directly (the repository's condition).
 */
export default defineConfig(pageViteConfig({ resolve: { conditions: ["@fdash-app/source"] } }));
