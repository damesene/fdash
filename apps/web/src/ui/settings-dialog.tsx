import type { UserSettingsDto } from "@fdash/contracts";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { SettingsPatch } from "../features/settings/use-settings.ts";
import { ModalDialog } from "./modal-dialog.tsx";

export interface SettingsDialogProps {
  readonly settings: UserSettingsDto;
  readonly saving: boolean;
  readonly onSave: (patch: SettingsPatch) => void;
  readonly onClose: () => void;
}

/** Personal settings stored on the server (brief 13): sent as a patch of the fields changed. */
export function SettingsDialog({ settings: live, saving, onSave, onClose }: SettingsDialogProps) {
  const { t } = useTranslation();
  // The patch holds what the user changed since opening the dialog, compared with what it showed
  // then: settings changed elsewhere meanwhile (they arrive live) must not be sent back as changes.
  const [settings] = useState(live);
  const [theme, setTheme] = useState(settings.theme);
  const [dateFormat, setDateFormat] = useState(settings.dateFormat);
  const [sizeFormat, setSizeFormat] = useState(settings.sizeFormat);
  const [showHidden, setShowHidden] = useState(settings.showHidden);
  const patch: SettingsPatch = {
    ...(theme === settings.theme ? {} : { theme }),
    ...(dateFormat === settings.dateFormat ? {} : { dateFormat }),
    ...(sizeFormat === settings.sizeFormat ? {} : { sizeFormat }),
    ...(showHidden === settings.showHidden ? {} : { showHidden }),
  };

  return (
    <ModalDialog title={t("settings.title")} onClose={onClose}>
      <form
        className="fd-dialog-form"
        onSubmit={(event) => {
          event.preventDefault();
          onSave(patch);
        }}
      >
        <label>
          {t("settings.theme")}
          <select
            data-autofocus
            value={theme}
            onChange={(event) => setTheme(event.target.value as typeof theme)}
          >
            <option value="system">{t("settings.themeSystem")}</option>
            <option value="light">{t("settings.themeLight")}</option>
            <option value="dark">{t("settings.themeDark")}</option>
          </select>
        </label>
        <label>
          {t("settings.dateFormat")}
          <select
            value={dateFormat}
            onChange={(event) => setDateFormat(event.target.value as typeof dateFormat)}
          >
            <option value="locale">{t("settings.dateLocale")}</option>
            <option value="iso">{t("settings.dateIso")}</option>
          </select>
        </label>
        <label>
          {t("settings.sizeFormat")}
          <select
            value={sizeFormat}
            onChange={(event) => setSizeFormat(event.target.value as typeof sizeFormat)}
          >
            <option value="binary">{t("settings.sizeBinary")}</option>
            <option value="decimal">{t("settings.sizeDecimal")}</option>
          </select>
        </label>
        <label className="fd-checkbox">
          <input
            type="checkbox"
            checked={showHidden}
            onChange={(event) => setShowHidden(event.target.checked)}
          />
          {t("settings.showHidden")}
        </label>
        <div className="fd-dialog-actions">
          <button type="button" onClick={onClose}>
            {t("settings.cancel")}
          </button>
          <button type="submit" disabled={saving || Object.keys(patch).length === 0}>
            {t("settings.save")}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}
