import { z } from "zod";

/**
 * Forward compatibility between fdash and plugins (D3, ADR-0020).
 *
 * At the start of every plugin process (host, task or sandbox) the core calls `lifecycle.hello`
 * of the plugin runtime interface (its fdash version, the versions of the plugin API it implements, its
 * capabilities, the run context) and the plugin answers with the version of the plugin API it was built against
 * and the capabilities it needs or can use. A missing required capability stops the plugin with a
 * clear message instead of failing later. A capability is for what a host lacks or
 * switches off; what the API has is said by its version, and existing calls never change shape within a line of
 * versions (docs/plugins.md "Versioning and compatibility"). The API stays `experimental` until fdash v1.
 */

/** Capabilities a host can offer. Append only; never rename or reuse a name. */
export const PLUGIN_CAPABILITIES = [
  "commands",
  "columns",
  "tasks",
  "kv.global",
  "kv.user",
  "vfs.provider",
  "operation.streams",
  "frame.v1",
  // M5 layer 3: the host imports of the runtime interface (WIT `log`, `settings`, `files`, `job`).
  "log",
  "settings.read",
  "files.read",
  "job.progress",
  "job.ask",
  // API 0.2 (ADR-0027): a command may answer `create-draft`, a job that waits for Start.
  "jobs.drafts",
  // API 0.3 (ADR-0033): an operation with the `download` role streams its file to a browser.
  "operation.download",
  // Tasks reach the hosts of the manifest's `permissions.network` over `http.fetch` (brief 8.8).
  "http.fetch",
  // plugin API 0.4 (OQ-12): a viewer page reports the file it shows (frame call `viewer.showing`).
  "frame.viewer.showing",
  // plugin API 0.5 (API 5.1.0): a command may answer `open-form`; the answer runs its `submit-command`.
  "forms",
  // Frame protocol 2 (M5-7): pages bound to their first document by a per-page token.
  "frame.v2",
  // Renditions phase 1 (ADR-0034): the `renditions` export makes thumbnails and screen sizes.
  "renditions",
  // ADR-0034 viewer use (API 5.5.0): a viewer page asks for renditions of the files it shows
  // (frame call `rendition.url`); fdash asks for the shown file's one while the page loads.
  "frame.renditions",
  // A page reads its plugin's settings (frame call `settings.get`, m6 item 18 follow-up).
  "frame.settings",
  // plugin API 0.6 (ADR-0038): a viewer page saves where the user is (frame call `state.save`, `init.state`).
  "frame.state",
  // plugin API 0.6 (ADR-0038): `contributes.pages`, pages in tabs of their own (slot `tab`, `init.files`).
  "frame.tab",
  // plugin API 0.6 (ADR-0038): files dragged from a list and dropped on a page in a tab (message `files.dropped`).
  "frame.drop",
  // plugin API 0.6 (ADR-0045): a page runs tasks of its plugin and hears of its jobs (`task.start`, `job.changed`).
  "frame.tasks",
  // plugin API 0.6 (ADR-0046): a page reads and writes what its plugin stored for the user (`kv.get`, `kv.set`, ...).
  "frame.kv",
  // plugin API 0.6.1 (ADR-0050): screens fdash draws from a description (`screens` export, `screen` import).
  "screens",
  // plugin API 0.6.1 (ADR-0052): a page changes its plugin's settings (frame call `settings.set`).
  "frame.settings.set",
  // plugin API 0.6.1 (ADR-0049): a plan may change an existing file (operation `edit-file`).
  "plan.edit",
  // plugin API 0.6.1 (ADR-0051): fdash finds lines and searches in a text file for a page (frame call `text.url`).
  "frame.text",
] as const;

/**
 * Capabilities no longer offered, each with its replacement: a plugin requiring one is refused
 * with a clear message instead of failing later. The names stay in `PLUGIN_CAPABILITIES`, so they
 * are never reused.
 */
export const WITHDRAWN_PLUGIN_CAPABILITIES: Readonly<
  Partial<Record<(typeof PLUGIN_CAPABILITIES)[number], string>>
> = {
  // Frame protocol 1 pages: a page a frame navigated to could call as the plugin (M5-7).
  "frame.v1": "frame.v2",
};

export const PluginCapabilitySchema = z.enum(PLUGIN_CAPABILITIES);

/** Whether a plugin can run on a host, and why not. Unknown capability names count as missing. */
export function missingCapabilities(
  host: { readonly capabilities: readonly string[] },
  plugin: { readonly requires: readonly string[] },
): readonly string[] {
  return plugin.requires.filter((capability) => !host.capabilities.includes(capability));
}

export type PluginCapability = z.infer<typeof PluginCapabilitySchema>;
