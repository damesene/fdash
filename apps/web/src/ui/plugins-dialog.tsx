import type { PluginDto } from "@fdash-app/contracts";
import { Button, FormError, Modal } from "@fdash-app/ui-kit";
import type { UploadFile } from "@fdash-app/web-core";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../features/errors/error-text.ts";
import { usePluginAdmin } from "../features/plugins/use-plugin-admin.ts";
import type { PostMessage } from "../features/shell/use-status-messages.ts";
import { useRestartActions, useRestartState } from "../features/system/use-restart.ts";
import { PluginInstallDialog, PluginRemoveDialog } from "./plugin-change-dialogs.tsx";
import { PluginListItem } from "./plugin-list-item.tsx";
import { PluginSettingsDialog } from "./plugin-settings-dialog.tsx";

export interface PluginsDialogProps {
  readonly onClose: () => void;
  /** Lets the user choose the package to install (`Platform.pickFiles`). */
  readonly pickFiles: () => Promise<readonly UploadFile[]>;
  readonly notify: PostMessage;
}

/**
 * The plugins page of the settings (brief 8.4, 8.8, 11.11): above the list, while changes wait,
 * "Changes take effect after a restart" with "Restart now" and "After jobs finish" (or the
 * scheduled restart with its cancel); the installed plugins with their status, reason,
 * permissions and pending change; "Install plugin…" uploads a package and asks for the
 * confirmation, Remove asks whether to keep the plugin's data; "Settings…" opens a plugin's
 * settings page in its place.
 */
export function PluginsDialog({ onClose, pickFiles, notify }: PluginsDialogProps) {
  const { t } = useTranslation();
  const admin = usePluginAdmin(t, notify);
  const restart = useRestartState().data;
  const [error, setError] = useState<string | null>(null);
  const restartActions = useRestartActions((cause) =>
    setError(t("plugins.adminFailed", { message: errorText(t, cause) })),
  );
  const [removing, setRemoving] = useState<PluginDto | null>(null);
  const [configuring, setConfiguring] = useState<PluginDto | null>(null);
  if (admin.staged !== null) {
    return (
      <PluginInstallDialog staged={admin.staged} onConfirm={admin.confirm} onCancel={admin.dismissStaged} />
    );
  }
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
  const install = () =>
    void pickFiles().then((files) => {
      const [file] = files;
      if (file !== undefined) void admin.upload(file);
    });
  const shownError = admin.error ?? error;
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
      {admin.plugins.length === 0 && !admin.loading ? <p>{t("plugins.empty")}</p> : null}
      <ul className="m-0 list-none p-0">
        {admin.plugins.map((plugin) => (
          <PluginListItem
            key={plugin.id}
            t={t}
            plugin={plugin}
            onEnable={admin.enable}
            onDisable={admin.disable}
            onRemove={setRemoving}
            onCancelChange={admin.cancelChange}
            onSettings={setConfiguring}
          />
        ))}
      </ul>
    </Modal>
  );
}
