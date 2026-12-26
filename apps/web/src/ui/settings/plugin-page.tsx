import type { PluginDto } from "@fdash-app/contracts";
import { Button, DetailList } from "@fdash-app/ui-kit";
import { permissionTexts, pluginActions, pluginStatusText } from "@fdash-app/web-core";
import { useTranslation } from "react-i18next";
import type { InstalledPluginParts } from "../../modules/index.ts";
import { pluginState, pluginText } from "./plugin-entry.tsx";
import { PluginSettings } from "./plugin-settings.tsx";
import type { SettingsScope } from "./scope.ts";
import type { PluginsPageState } from "./use-plugins-page.ts";
import type { SettingsSaver } from "./use-settings-saver.ts";

export interface PluginPageProps {
  readonly plugin: PluginDto;
  readonly page: PluginsPageState;
  /** What modules add to it. */
  readonly parts: InstalledPluginParts;
  readonly scope: SettingsScope;
  readonly saver: SettingsSaver;
}

/**
 * The page of one plugin: its version, source and permissions, what can be done with it, its keys and its settings.
 * Only an installed plugin can be removed, and only here.
 */
export function PluginPage({ plugin, page, parts, scope, saver }: PluginPageProps) {
  const { t } = useTranslation();
  const actions = pluginActions(plugin);
  const state = pluginState(t, plugin);
  const source =
    plugin.source === "builtin"
      ? t("plugins.builtin")
      : (page.offers.sources[plugin.id] ?? t("plugins.fromFile"));
  const permissions = permissionTexts(plugin.permissions).map((text) => pluginText(t, text));
  return (
    <div className="grid gap-3 pt-4">
      <DetailList
        items={[
          [t("plugins.versionLabel"), plugin.version],
          [t("plugins.source"), source],
          [t("plugins.permissions.title"), permissions.join("; ")],
          [
            t("plugins.state"),
            state === undefined ? (
              pluginText(t, pluginStatusText(plugin))
            ) : (
              <span key="state" className={state.tone === "danger" ? "text-danger" : "text-job-partial-fg"}>
                {state.text}
              </span>
            ),
          ],
        ]}
      />
      {parts.note}
      <div className="flex flex-wrap items-center gap-2 empty:hidden">
        {parts.action}
        {actions.cancelChange ? (
          <Button onClick={() => page.admin.cancelChange(plugin.id)}>{t("plugins.cancelChange")}</Button>
        ) : null}
        {actions.remove ? (
          <Button className="text-danger" onClick={() => page.askRemoval(plugin)}>
            {t("plugins.remove")}
          </Button>
        ) : null}
      </div>
      {parts.details}
      {actions.settings ? (
        <div>
          <PluginSettings plugin={plugin} scope={scope} saver={saver} />
        </div>
      ) : null}
    </div>
  );
}
