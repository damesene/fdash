import { ENABLED_MODULES, type WebManifestMembers } from "@fdash-app/web-core";
import { type ShareTargetRoute, shareTargetRoute } from "./service-worker/sw-routing.ts";

/**
 * The web app manifest (brief 11.9) without what modules add: the app's name, how it opens and
 * its icons (`public/icons/`). `display_override` lets an installed desktop app draw its tabs in
 * the title bar (ADR-0028).
 */
const BASE_MANIFEST: WebManifestMembers = {
  id: "/",
  name: "fdash",
  short_name: "fdash",
  description: "Self-hosted web file manager",
  start_url: "/",
  scope: "/",
  display_override: ["window-controls-overlay"],
  display: "standalone",
  background_color: "#1e293b",
  theme_color: "#1e293b",
  icons: [
    { src: "/icons/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
    { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
    { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    { src: "/icons/icon-maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
    { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    { src: "/icons/icon-monochrome-512.png", sizes: "512x512", type: "image/png", purpose: "monochrome" },
  ],
};

/** A generated manifest: its text and the share route the service worker is built with. */
export interface GeneratedWebManifest {
  /** The manifest as served at `/manifest.webmanifest`. */
  readonly text: string;
  /** The manifest's share route, `null` when it offers no share target. */
  readonly shareTarget: ShareTargetRoute | null;
}

/**
 * Generates the web app manifest when the app is built (the `fdash-web-manifest` plugin in
 * `vite.config.ts`): the base manifest with the members the enabled modules add (`members`, by
 * default those of the web-core registry), so a module switched off adds nothing, such as the
 * share target's `share_target` (OQ-9).
 */
export function generateWebManifest(
  members: WebManifestMembers = ENABLED_MODULES.webManifest,
): GeneratedWebManifest {
  const manifest = { ...BASE_MANIFEST, ...members };
  return { text: `${JSON.stringify(manifest, null, 2)}\n`, shareTarget: shareTargetRoute(manifest) };
}
