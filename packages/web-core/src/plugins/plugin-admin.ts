import type { PluginDto, RestartStateDto, StagedPluginDto } from "@fdash-app/contracts";

/** A text of the plugins page as an i18next key and its values; the app translates it. */
export interface PluginText {
  readonly key: string;
  readonly values?: Readonly<Record<string, string>>;
}

/** A plugin's status in words (brief 11.11): enabled, disabled, disabled after crashes, failed. */
export function pluginStatusText(plugin: PluginDto): PluginText {
  return { key: `plugins.status.${plugin.status}` };
}

/**
 * The label of a change waiting for the restart (brief 11.11): "Installs after restart",
 * "Removed after restart" or "Updates to <version> after restart"; `null` without one.
 */
export function pendingChangeText(plugin: PluginDto): PluginText | null {
  const pending = plugin.pending;
  if (pending === undefined) return null;
  switch (pending.kind) {
    case "install":
      return { key: "plugins.pending.install" };
    case "remove":
      return { key: "plugins.pending.remove" };
    case "upgrade":
      return { key: "plugins.pending.upgrade", values: { version: pending.version } };
  }
}

/**
 * What a plugin may do (brief 8.8), one line each: reading files, and the hosts its server code
 * may reach; a plugin that asks for nothing says so.
 */
export function permissionTexts(permissions: PluginDto["permissions"]): readonly PluginText[] {
  const texts: PluginText[] = [];
  if (permissions.fs === "read") texts.push({ key: "plugins.permissions.fsRead" });
  if (permissions.network.length > 0) {
    texts.push({ key: "plugins.permissions.network", values: { hosts: permissions.network.join(", ") } });
  }
  return texts.length === 0 ? [{ key: "plugins.permissions.none" }] : texts;
}

/** A permission the install confirmation names. */
export interface StagedPermission {
  readonly text: PluginText;
  /** The installed version may not do it. */
  readonly added: boolean;
}

/**
 * What a checked package asks for, each permission once: first what an update adds to what the installed version
 * may do, then the rest. Nothing is marked as added for a new plugin.
 */
export function stagedPermissions(
  staged: StagedPluginDto,
  installed: PluginDto | undefined,
): readonly StagedPermission[] {
  const { fs, network } = staged.plugin.permissions;
  const all = (texts: readonly PluginText[], added: boolean) => texts.map((text) => ({ text, added }));
  if (staged.upgradeFrom === undefined || installed === undefined) {
    return all(permissionTexts({ fs, network }), false);
  }
  const before = installed.permissions;
  const isNewRead = fs === "read" && before.fs !== "read";
  const added = {
    fs: isNewRead ? fs : "none",
    network: network.filter((host) => !before.network.includes(host)),
  } as const;
  const kept = {
    fs: isNewRead ? "none" : fs,
    network: network.filter((host) => before.network.includes(host)),
  } as const;
  const asks = (some: PluginDto["permissions"]) => some.fs !== "none" || some.network.length > 0;
  if (!asks(added)) return all(permissionTexts(kept), false);
  return [...all(permissionTexts(added), true), ...(asks(kept) ? all(permissionTexts(kept), false) : [])];
}

/**
 * The plugins page's order: the plugins named in `first` (those with an update), then those the user installed, then the
 * built-in ones, by name within each group.
 */
export function orderedPlugins(
  plugins: readonly PluginDto[],
  first: readonly string[],
): readonly PluginDto[] {
  const group = (plugin: PluginDto) =>
    first.includes(plugin.id) ? 0 : plugin.source === "installed" ? 1 : 2;
  return [...plugins].sort(
    (a, b) => group(a) - group(b) || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1),
  );
}

/** What the install confirmation asks about: a new plugin or an upgrade from the installed version. */
export function stagedTitle(staged: StagedPluginDto): PluginText {
  const values = { name: staged.plugin.name, version: staged.plugin.version };
  return staged.upgradeFrom === undefined
    ? { key: "plugins.install.confirmNew", values }
    : { key: "plugins.install.confirmUpgrade", values: { ...values, from: staged.upgradeFrom } };
}

/** What the owner can do with a listed plugin now. */
export interface PluginActions {
  readonly enable: boolean;
  readonly disable: boolean;
  /** Stage its removal: installed plugins without a pending change. */
  readonly remove: boolean;
  /** Drop the change waiting for the restart. */
  readonly cancelChange: boolean;
  /** Open its settings (API 5.1.0): a plugin with settings that is not waiting to be installed. */
  readonly settings: boolean;
}

export function pluginActions(plugin: PluginDto): PluginActions {
  const staged = plugin.pending?.kind === "install";
  return {
    enable: !staged && (plugin.status === "disabled" || plugin.status === "autoDisabled"),
    disable: plugin.status === "enabled",
    remove: plugin.source === "installed" && plugin.pending === undefined,
    cancelChange: plugin.pending !== undefined,
    settings: !staged && plugin.hasSettings === true,
  };
}

/** Plugins the core disabled after repeated crashes since the previous list (brief 8.10: notify). */
export function newlyAutoDisabled(
  previous: readonly PluginDto[] | undefined,
  next: readonly PluginDto[],
): readonly PluginDto[] {
  if (previous === undefined) return [];
  const before = new Map(previous.map((plugin) => [plugin.id, plugin.status]));
  return next.filter(
    (plugin) => plugin.status === "autoDisabled" && before.get(plugin.id) !== "autoDisabled",
  );
}

/**
 * Whether the Settings item shows its dot (brief 11.11): plugin changes wait for a restart, or a
 * restart is scheduled.
 */
export function restartAttention(state: RestartStateDto | undefined): boolean {
  return state !== undefined && (state.pendingChanges || state.status !== "idle");
}

/**
 * Where a restart is, for the restart overlay (brief 11.11): `restarting` from the moment it began
 * until the core answers again, `restarted` once it answers with another start id (the page then
 * reloads by itself), `none` otherwise.
 */
export function restartPhase(
  state: RestartStateDto | undefined,
  restartingFrom: string | undefined,
): "none" | "restarting" | "restarted" {
  if (restartingFrom === undefined) return state?.status === "restarting" ? "restarting" : "none";
  return state !== undefined && state.startId !== restartingFrom ? "restarted" : "restarting";
}
