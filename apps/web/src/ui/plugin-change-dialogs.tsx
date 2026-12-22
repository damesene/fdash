import type { PluginDto, StagedPluginDto } from "@fdash-app/contracts";
import { Button, Checkbox, Modal } from "@fdash-app/ui-kit";
import { permissionTexts, stagedTitle } from "@fdash-app/web-core";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { pluginText } from "./plugin-list-item.tsx";

/**
 * The install confirmation (brief 8.8, OQ-4): the checked package's name and version (or the
 * upgrade), what it may do, and the trust statement, including that the browser cannot hold its
 * pages to the network permissions. Nothing is installed before Install.
 */
export function PluginInstallDialog({
  staged,
  onConfirm,
  onCancel,
}: {
  readonly staged: StagedPluginDto;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Modal
      title={pluginText(t, stagedTitle(staged))}
      onClose={onCancel}
      actions={
        <>
          <Button onClick={onCancel}>{t("plugins.install.cancel")}</Button>
          <Button variant="primary" onClick={onConfirm}>
            {t("plugins.install.confirm")}
          </Button>
        </>
      }
    >
      {staged.plugin.description === undefined ? null : <p className="mb-3">{staged.plugin.description}</p>}
      <h3 className="m-0 text-base font-semibold">{t("plugins.permissions.title")}</h3>
      <ul className="mb-3 list-disc pl-5">
        {permissionTexts(staged.plugin.permissions).map((text) => (
          <li key={text.key}>{pluginText(t, text)}</li>
        ))}
      </ul>
      <p className="m-0">{t("plugins.install.trust")}</p>
    </Modal>
  );
}

/** Removing a plugin (brief 8.4): staged for the restart, its stored data kept unless asked. */
export function PluginRemoveDialog({
  plugin,
  onRemove,
  onCancel,
}: {
  readonly plugin: PluginDto;
  readonly onRemove: (deleteData: boolean) => void;
  readonly onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [deleteData, setDeleteData] = useState(false);
  return (
    <Modal
      title={t("plugins.removal.title", { name: plugin.name })}
      onClose={onCancel}
      actions={
        <>
          <Button onClick={onCancel}>{t("plugins.removal.cancel")}</Button>
          <Button variant="danger" onClick={() => onRemove(deleteData)}>
            {t("plugins.removal.confirm")}
          </Button>
        </>
      }
    >
      <Checkbox
        label={t("plugins.removal.deleteData")}
        checked={deleteData}
        onCheckedChange={setDeleteData}
      />
    </Modal>
  );
}
