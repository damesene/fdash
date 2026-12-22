import type { PluginDto } from "@fdash-app/contracts";
import { Button, FormError, FormFields, Modal } from "@fdash-app/ui-kit";
import { useTranslation } from "react-i18next";
import { failureText } from "../features/errors/error-text.ts";
import { formItems } from "../features/plugins/form-items.ts";
import { usePluginSettings } from "../features/plugins/use-plugin-settings.ts";
import type { PostMessage } from "../features/shell/use-status-messages.ts";

export interface PluginSettingsDialogProps {
  readonly plugin: PluginDto;
  readonly onClose: () => void;
  readonly notify: PostMessage;
}

/**
 * The settings page of a plugin (brief 8.8, M5-3), reached from the plugins page: a form drawn from
 * the manifest's settings schema. A secret (an API key) is typed but never shown again: the page
 * says only whether one is stored, an empty field keeps it, and "Remove the stored …" clears it.
 */
export function PluginSettingsDialog({ plugin, onClose, notify }: PluginSettingsDialogProps) {
  const { t } = useTranslation();
  const settings = usePluginSettings(plugin, t, notify, onClose);
  return (
    <Modal
      title={t("pluginSettings.title", { name: plugin.name })}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>{t("pluginSettings.cancel")}</Button>
          <Button
            variant="primary"
            disabled={settings.loading || settings.saving}
            onClick={() => void settings.save()}
          >
            {t("pluginSettings.save")}
          </Button>
        </>
      }
    >
      {settings.loadError === null ? null : <FormError>{failureText(t, settings.loadError)}</FormError>}
      {settings.error === null ? null : <FormError>{settings.error}</FormError>}
      <FormFields
        fields={formItems(t, settings.fields, settings.problems)}
        values={settings.draft}
        onChange={settings.change}
      />
    </Modal>
  );
}
