import type { PluginDto } from "@fdash-app/contracts";
import { Button, FormError, Modal, ViewTabs } from "@fdash-app/ui-kit";
import { orderedPlugins, type UploadFile } from "@fdash-app/web-core";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../features/errors/error-text.ts";
import type { Formatters } from "../features/panel/format.ts";
import { usePluginAdmin } from "../features/plugins/use-plugin-admin.ts";
import type { PostMessage } from "../features/shell/use-status-messages.ts";
import { useRestartActions, useRestartState } from "../features/system/use-restart.ts";
import type { Modules } from "../modules/index.ts";
import { PluginInstallDialog, PluginRemoveDialog } from "./plugin-change-dialogs.tsx";
import { PluginListItem } from "./plugin-list-item.tsx";
import { PluginSettingsDialog } from "./plugin-settings-dialog.tsx";

/** What modules add to the plugins page. */
export type PluginsPageModules = Pick<Modules, "pluginsTabs" | "pluginsHeadings" | "installedPlugin">;

export interface PluginsDialogProps {
  readonly onClose: () => void;
  /** Lets the user choose the package to install (`Platform.pickFiles`). */
  readonly pickFiles: () => Promise<readonly UploadFile[]>;
  readonly notify: PostMessage;
  readonly modules: PluginsPageModules;
  readonly formats: Formatters;
}

const INSTALLED = "installed";

/**
 * The plugins page of the settings (brief 8.4, 8.8, 11.11): above the list, while changes wait,
 * "Changes take effect after a restart" with "Restart now" and "After jobs finish" (or the
 * scheduled restart with its cancel); the installed plugins with their status, reason,
 * permissions and pending change; "Install from file…" uploads a package and asks for the
 * confirmation, Remove asks whether to keep the plugin's data; "Settings…" opens a plugin's
 * settings page in its place. Modules may add tabs beside the installed plugins; a package one of them had the core
 * check goes through the same confirmation.
 */
export function PluginsDialog({ onClose, pickFiles, notify, modules, formats }: PluginsDialogProps) {
  const { t } = useTranslation();
  const admin = usePluginAdmin(t, notify);
  const restart = useRestartState().data;
  const [error, setError] = useState<string | null>(null);
  const restartActions = useRestartActions((cause) =>
    setError(t("plugins.adminFailed", { message: errorText(t, cause) })),
  );
  const [removing, setRemoving] = useState<PluginDto | null>(null);
  const [configuring, setConfiguring] = useState<PluginDto | null>(null);
  const [tab, setTab] = useState(INSTALLED);
  const [first, setFirst] = useState<{ readonly asOf?: string; readonly ids: readonly string[] }>({
    ids: [],
  });
  const onFirst = useCallback(
    (asOf: string, ids: readonly string[]) =>
      setFirst((taken) => (taken.asOf === asOf ? taken : { asOf, ids })),
    [],
  );
  if (configuring !== null) {
    return <PluginSettingsDialog plugin={configuring} onClose={() => setConfiguring(null)} notify={notify} />;
  }
  if (removing !== null) {
    return (
      <PluginRemoveDialog
        plugin={removing}
        onCancel={() => setRemoving(null)}
        onRemove={(deleteData) => {
          setRemoving(null);
          admin.remove(removing, deleteData);
        }}
      />
    );
  }
  // After what the user has open already: a package that arrives does not take its place.
  const { staged } = admin;
  if (staged !== null) {
    return (
      <PluginInstallDialog
        key={staged.token}
        staged={staged}
        installed={admin.plugins.find((plugin) => plugin.id === staged.plugin.id)}
        onConfirm={(keepData) => admin.confirm(staged, keepData)}
        onCancel={() => admin.dismiss(staged)}
      />
    );
  }
  const install = () =>
    void pickFiles().then((files) => {
      const [file] = files;
      if (file !== undefined) void admin.upload(file);
    });
  const shownError = admin.error ?? error;
  const page = { plugins: admin.plugins, formats, onStaged: admin.ask, onFirst };
  const tabs = modules.pluginsTabs(page);
  const installed = (
    <>
      {modules.pluginsHeadings(page)}
      {admin.plugins.length === 0 && !admin.loading ? <p>{t("plugins.empty")}</p> : null}
      <ul className="m-0 list-none p-0">
        {orderedPlugins(admin.plugins, first.ids).map((plugin) => (
          <PluginListItem
            key={plugin.id}
            t={t}
            plugin={plugin}
            onEnable={admin.enable}
            onDisable={admin.disable}
            onRemove={setRemoving}
            onCancelChange={admin.cancelChange}
            onSettings={setConfiguring}
            extra={modules.installedPlugin({ ...page, plugin })}
          />
        ))}
      </ul>
    </>
  );
  return (
    <Modal
      title={t("plugins.title")}
      onClose={onClose}
      actions={
        <>
          <Button onClick={install} disabled={admin.uploading}>
            {admin.uploading ? t("plugins.install.uploading") : t("plugins.install.open")}
          </Button>
          <Button variant="primary" onClick={onClose}>
            {t("plugins.close")}
          </Button>
        </>
      }
    >
      {restart?.status === "scheduled" ? (
        <section aria-label={t("plugins.restart.notice")} className="mb-3 rounded-md bg-notice-bg p-2">
          <p className="m-0 mb-2">{t("plugins.restart.scheduled", { count: restart.runningJobs })}</p>
          <Button onClick={restartActions.cancel}>{t("plugins.restart.cancel")}</Button>
        </section>
      ) : restart?.pendingChanges === true ? (
        <section aria-label={t("plugins.restart.notice")} className="mb-3 rounded-md bg-notice-bg p-2">
          <p className="m-0 mb-2">{t("plugins.restart.notice")}</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => restartActions.request("now")}>{t("plugins.restart.now")}</Button>
            <Button onClick={() => restartActions.request("afterJobs")}>
              {t("plugins.restart.afterJobs")}
            </Button>
          </div>
        </section>
      ) : null}
      {shownError === null ? null : <FormError>{shownError}</FormError>}
      {tabs.length === 0 ? (
        installed
      ) : (
        <ViewTabs
          label={t("plugins.title")}
          tabs={[{ id: INSTALLED, label: t("plugins.installed") }, ...tabs]}
          shown={tab}
          onSelect={setTab}
        >
          {tabs.find((one) => one.id === tab)?.content ?? installed}
        </ViewTabs>
      )}
    </Modal>
  );
}
