import type { PluginDto, StagedPluginDto } from "@fdash-app/contracts";
import { Button, Checkbox, Modal } from "@fdash-app/ui-kit";
import { stagedPermissions, stagedTitle } from "@fdash-app/web-core";
import { type MouseEventHandler, useState } from "react";
import { useTranslation } from "react-i18next";
import { pluginText } from "./plugin-list-item.tsx";

/** Leaves out the second click of a double click: it was meant for the confirmation that stood here before. */
function onceRead(answer: () => void): MouseEventHandler {
  return (event) => {
    if (event.detail <= 1) answer();
  };
}

/**
 * The install confirmation (brief 8.8, OQ-4): the checked package's name and version (or the
 * upgrade), what it may do, and the trust statement, including that the browser cannot hold its
 * pages to the network permissions. An update marks what it asks for besides the installed version, a step back to
 * an older version warns, and a plugin that is here from another source asks what becomes of its data (ADR-0047).
 * Nothing is installed before Install.
 */
export function PluginInstallDialog({
  staged,
  installed,
  onConfirm,
  onCancel,
}: {
  readonly staged: StagedPluginDto;
  /** The installed plugin of the same id. */
  readonly installed: PluginDto | undefined;
  readonly onConfirm: (keepData: boolean) => void;
  readonly onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [keepData, setKeepData] = useState(false);
  return (
    <Modal
      title={pluginText(t, stagedTitle(staged))}
      onClose={onCancel}
      actions={
        <>
          <Button onClick={onceRead(onCancel)}>{t("plugins.install.cancel")}</Button>
          <Button variant="primary" onClick={onceRead(() => onConfirm(keepData))}>
            {t("plugins.install.confirm")}
          </Button>
        </>
      }
    >
      {staged.plugin.description === undefined ? null : <p className="mb-3">{staged.plugin.description}</p>}
      <h3 className="m-0 text-base font-semibold">{t("plugins.permissions.title")}</h3>
      <ul className="mb-3 list-disc pl-5">
        {stagedPermissions(staged, installed).map(({ text, added }) => (
          <li key={`${text.key} ${added}`} className={added ? "font-semibold" : undefined}>
            {added
              ? t("plugins.install.newPermission", { permission: pluginText(t, text) })
              : pluginText(t, text)}
          </li>
        ))}
      </ul>
      {staged.downgrade === true ? (
        <p className="mb-3 font-semibold">{t("plugins.install.downgrade")}</p>
      ) : null}
      {staged.otherSource === true ? (
        <div className="mb-3">
          <p className="m-0">{t("plugins.install.otherSource")}</p>
          <Checkbox label={t("plugins.install.keepData")} checked={keepData} onCheckedChange={setKeepData} />
        </div>
      ) : null}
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
