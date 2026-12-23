/**
 * The groups of the keyboard shortcuts page (owner decision 2026-12-20), in the order shown. A
 * command belongs to the group it declares (`Command.shortcutGroup`: a feature module's command
 * names its own, the core knows no module namespaces), else to the group of its id: the namespace
 * before the first dot, with a few single ids placed where people look for them.
 */
export const SHORTCUT_GROUPS = [
  "navigation",
  "selection",
  "files",
  "clipboard",
  "tabs",
  "view",
  "panels",
  "other",
] as const;

export type ShortcutGroup = (typeof SHORTCUT_GROUPS)[number];

const BY_ID: Readonly<Record<string, ShortcutGroup>> = {
  "entry.open": "navigation",
  "entry.contextMenu": "other",
};

const BY_NAMESPACE: Readonly<Record<string, ShortcutGroup>> = {
  navigate: "navigation",
  cursor: "navigation",
  path: "navigation",
  selection: "selection",
  entry: "files",
  folder: "files",
  file: "files",
  clipboard: "clipboard",
  tab: "tabs",
  view: "view",
  panel: "panels",
  root: "panels",
};

/**
 * The group of a command: the one it declares, else by its id; commands of unknown namespaces
 * (plugins, jobs, settings) are "other".
 */
export function shortcutGroup(commandId: string, declared?: ShortcutGroup): ShortcutGroup {
  const namespace = commandId.split(".", 1)[0] ?? "";
  return declared ?? BY_ID[commandId] ?? BY_NAMESPACE[namespace] ?? "other";
}
