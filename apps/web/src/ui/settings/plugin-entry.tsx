import type { PluginDto } from "@fdash-app/contracts";
import { EntryRow, Switch, type TextRange } from "@fdash-app/ui-kit";
import { type PluginText, pendingChangeText, pluginActions, pluginStatusText } from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { reasonText } from "../../features/errors/error-text.ts";
import type { InstalledPluginParts } from "../../modules/index.ts";
import type { PluginsPageState } from "./use-plugins-page.ts";

export function pluginText(t: TFunction, text: PluginText): string {
  return t(text.key, text.values ?? {});
}

/** What to know about a plugin besides whether it is on: why it does not run, or what waits for the restart. */
export function pluginState(
  t: TFunction,
  plugin: PluginDto,
): { readonly text: string; readonly tone: "waiting" | "danger" } | undefined {
  if (plugin.pendingError !== undefined) {
    const message = reasonText(t, plugin.pendingError.code);
    return { text: t("plugins.pendingFailed", { message }), tone: "danger" };
  }
  const pending = pendingChangeText(plugin);
  if (pending !== null) return { text: pluginText(t, pending), tone: "waiting" };
  if (plugin.status === "enabled" || plugin.status === "disabled") return undefined;
  const status = pluginText(t, pluginStatusText(plugin));
  return { text: plugin.reason === undefined ? status : `${status}: ${plugin.reason}`, tone: "danger" };
}

/** Switches a plugin on and off, in the list and on its page. */
export function PluginSwitch({
  plugin,
  admin,
}: {
  readonly plugin: PluginDto;
  readonly admin: PluginsPageState["admin"];
}) {
  const { enable, disable } = pluginActions(plugin);
  return (
    <Switch
      label={plugin.name}
      checked={plugin.status === "enabled"}
      disabled={!enable && !disable}
      onCheckedChange={(on) => (on ? admin.enable : admin.disable)(plugin.id)}
    />
  );
}

export interface PluginEntryProps {
  readonly plugin: PluginDto;
  readonly found?: TextRange | undefined;
  readonly page: PluginsPageState;
  /** What modules add to it. */
  readonly parts: InstalledPluginParts;
  readonly onOpen: () => void;
}

/**
 * One plugin of the plugins page (brief 8.8, 11.11): its name and version, that it is built in, one line about it with
 * what waits for the restart or why it does not run, and its switch. The rest is on its own page.
 */
export function PluginEntry({ plugin, found, page, parts, onOpen }: PluginEntryProps) {
  const { t } = useTranslation();
  return (
    <EntryRow
      label={plugin.name}
      found={found}
      detail={plugin.version}
      tag={plugin.source === "builtin" ? t("plugins.builtin") : undefined}
      description={plugin.description}
      state={pluginState(t, plugin)}
      dimmed={plugin.status !== "enabled"}
      open={{ label: plugin.name, onOpen }}
      below={parts.note}
    >
      {parts.action}
      <PluginSwitch plugin={plugin} admin={page.admin} />
    </EntryRow>
  );
}
