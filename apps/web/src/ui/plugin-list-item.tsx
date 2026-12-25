import type { PluginDto } from "@fdash-app/contracts";
import { Button } from "@fdash-app/ui-kit";
import {
  type PluginText,
  pendingChangeText,
  permissionTexts,
  pluginActions,
  pluginStatusText,
} from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import type { ReactNode } from "react";
import { reasonText } from "../features/errors/error-text.ts";

export interface PluginListItemProps {
  readonly plugin: PluginDto;
  readonly onEnable: (id: string) => void;
  readonly onDisable: (id: string) => void;
  readonly onRemove: (plugin: PluginDto) => void;
  readonly onCancelChange: (id: string) => void;
  /** Opens the plugin's settings page. */
  readonly onSettings: (plugin: PluginDto) => void;
  /** What modules add to the entry. */
  readonly extra?: ReactNode;
}

export function pluginText(t: TFunction, text: PluginText): string {
  return t(text.key, text.values ?? {});
}

/**
 * One plugin of the plugins page (brief 8.8, 11.11): its name and version, status and why it is
 * not enabled, the change waiting for the restart ("Installs after restart"), what it may do, and
 * the buttons that apply to it now. A region named after the plugin.
 */
export function PluginListItem({ t, ...props }: PluginListItemProps & { readonly t: TFunction }) {
  const { plugin } = props;
  const actions = pluginActions(plugin);
  const pending = pendingChangeText(plugin);
  return (
    <li>
      <section aria-label={plugin.name} className="flex flex-col gap-1 border-b border-border py-2">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <h3 className="m-0 text-base font-semibold">{plugin.name}</h3>
          <span className="text-meta text-muted-fg">
            {t("plugins.version", { version: plugin.version })}
            {plugin.source === "builtin" ? ` · ${t("plugins.builtin")}` : ""}
          </span>
        </div>
        {plugin.description === undefined ? null : <p className="m-0">{plugin.description}</p>}
        <p className="m-0 text-muted-fg">
          {pluginText(t, pluginStatusText(plugin))}
          {plugin.reason === undefined ? "" : `: ${plugin.reason}`}
        </p>
        {pending === null ? null : <p className="m-0 font-semibold">{pluginText(t, pending)}</p>}
        {plugin.pendingError === undefined ? null : (
          <p className="m-0 text-danger">
            {t("plugins.pendingFailed", { message: reasonText(t, plugin.pendingError.code) })}
          </p>
        )}
        <p className="m-0 text-meta text-muted-fg">
          {t("plugins.permissions.title")}:{" "}
          {permissionTexts(plugin.permissions)
            .map((text) => pluginText(t, text))
            .join("; ")}
        </p>
        {props.extra}
        <div className="flex flex-wrap gap-2 pt-1">
          {actions.settings ? (
            <Button size="sm" onClick={() => props.onSettings(plugin)}>
              {t("pluginSettings.open")}
            </Button>
          ) : null}
          {actions.enable ? (
            <Button size="sm" onClick={() => props.onEnable(plugin.id)}>
              {t("plugins.enable")}
            </Button>
          ) : null}
          {actions.disable ? (
            <Button size="sm" onClick={() => props.onDisable(plugin.id)}>
              {t("plugins.disable")}
            </Button>
          ) : null}
          {actions.remove ? (
            <Button size="sm" onClick={() => props.onRemove(plugin)}>
              {t("plugins.remove")}
            </Button>
          ) : null}
          {actions.cancelChange ? (
            <Button size="sm" onClick={() => props.onCancelChange(plugin.id)}>
              {t("plugins.cancelChange")}
            </Button>
          ) : null}
        </div>
      </section>
    </li>
  );
}
