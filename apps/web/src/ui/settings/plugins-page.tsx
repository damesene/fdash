import { FormError, ViewTabs } from "@fdash-app/ui-kit";
import { useTranslation } from "react-i18next";
import type { Formatters } from "../../features/panel/format.ts";
import type { Modules } from "../../modules/index.ts";
import { PluginInstallDialog, PluginRemoveDialog } from "./plugin-change-dialogs.tsx";
import { PluginEntry } from "./plugin-entry.tsx";
import { INSTALLED_TAB, type PluginsPageState } from "./use-plugins-page.ts";

/** What modules add to the plugins page. */
export type PluginsPageModules = Pick<
  Modules,
  "pluginsTabs" | "pluginsSubtitles" | "pluginsHeadings" | "pluginsWatches" | "installedPlugin"
>;

export interface PluginsPageProps {
  readonly page: PluginsPageState;
  readonly modules: PluginsPageModules;
  readonly formats: Formatters;
}

/**
 * The plugins page of the settings (brief 8.4, 8.8, 11.11): the installed plugins, one dense row each, those with an
 * update first. Modules may add tabs beside them.
 */
export function PluginsPage({
  page,
  modules,
  formats,
  onOpen,
}: PluginsPageProps & { readonly onOpen: (pluginId: string) => void }) {
  const { t } = useTranslation();
  const { plugins, admin, offers } = page;
  const shared = { plugins, formats };
  const tabs = modules.pluginsTabs(shared);
  const installed = (
    <>
      {plugins.length === 0 && !admin.loading ? <p>{t("plugins.empty")}</p> : null}
      <ul aria-label={t("plugins.installed")} className="m-0 list-none p-0">
        {plugins.map((plugin) => (
          <PluginEntry
            key={plugin.id}
            plugin={plugin}
            page={page}
            parts={modules.installedPlugin({ ...shared, plugin })}
            onOpen={() => onOpen(plugin.id)}
          />
        ))}
      </ul>
    </>
  );
  return (
    <div className="grid gap-2 pt-2">
      {page.error === null ? null : <FormError>{page.error}</FormError>}
      {modules.pluginsHeadings(shared)}
      {tabs.length === 0 ? (
        installed
      ) : (
        <ViewTabs
          label={t("plugins.title")}
          tabs={[
            { id: INSTALLED_TAB, label: t("plugins.installed"), count: plugins.length },
            ...tabs.map(({ id, label }) => ({ id, label, count: offers.tabCounts[id] })),
          ]}
          shown={page.tab}
          onSelect={page.showTab}
        >
          {tabs.find((one) => one.id === page.tab)?.content ?? installed}
        </ViewTabs>
      )}
    </div>
  );
}

/**
 * What the plugins page asks, over the window: whether to remove a plugin, and the confirmation of a checked package,
 * wherever it came from (a file, or a module that downloaded it). One question at a time; a package that arrives does
 * not take the place of the one the user is answering.
 */
export function PluginQuestions({ page, modules, formats }: PluginsPageProps) {
  const { admin, removing, askRemoval } = page;
  const { staged } = admin;
  return (
    <>
      {modules.pluginsWatches({
        plugins: admin.plugins,
        formats,
        onStaged: admin.ask,
        onOffers: page.onOffers,
      })}
      {removing !== null ? (
        <PluginRemoveDialog
          plugin={removing}
          onCancel={() => askRemoval(null)}
          onRemove={(deleteData) => {
            askRemoval(null);
            admin.remove(removing, deleteData);
          }}
        />
      ) : staged !== null ? (
        <PluginInstallDialog
          key={staged.token}
          staged={staged}
          installed={admin.plugins.find((plugin) => plugin.id === staged.plugin.id)}
          onConfirm={(keepData) => admin.confirm(staged, keepData)}
          onCancel={() => admin.dismiss(staged)}
        />
      ) : null}
    </>
  );
}
