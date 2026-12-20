import type { UserSettingsDto } from "@fdash/contracts";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { SettingsPatch } from "../features/settings/use-settings.ts";

export interface SettingsDialogProps {
  readonly settings: UserSettingsDto;
  readonly saving: boolean;
  readonly onSave: (patch: SettingsPatch) => void;
  readonly onClose: () => void;
}

/** Personal settings stored on the server (brief 13): sent as a patch of the fields changed. */
export function SettingsDialog({ settings, saving, onSave, onClose }: SettingsDialogProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const [theme, setTheme] = useState(settings.theme);
  const [dateFormat, setDateFormat] = useState(settings.dateFormat);
  const [sizeFormat, setSizeFormat] = useState(settings.sizeFormat);
  const [showHidden, setShowHidden] = useState(settings.showHidden);
  const dialog = useRef<HTMLDialogElement>(null);

  // A modal <dialog>: the rest of the page is inert (Tab stays inside, the app keymap sees a
  // dialog), and closing returns focus to where it was (brief 11.10).
  useEffect(() => {
    const element = dialog.current;
    if (element === null) return undefined;
    // The browser restores focus only when `close()` runs while the dialog is still in the page;
    // React removes it first, so the element focused before opening is focused again here (M2-25).
    const previous = element.ownerDocument.activeElement;
    if (!element.open) element.showModal();
    return () => {
      element.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  const patch: SettingsPatch = {
    ...(theme === settings.theme ? {} : { theme }),
    ...(dateFormat === settings.dateFormat ? {} : { dateFormat }),
    ...(sizeFormat === settings.sizeFormat ? {} : { sizeFormat }),
    ...(showHidden === settings.showHidden ? {} : { showHidden }),
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      className="fd-dialog"
      onCancel={(event) => {
        // Escape: the app closes the dialog itself, so its state stays the source of truth.
        event.preventDefault();
        onClose();
      }}
    >
      <form
        className="fd-dialog-form"
        onSubmit={(event) => {
          event.preventDefault();
          onSave(patch);
        }}
      >
        <h2 id={titleId}>{t("settings.title")}</h2>
        <label>
          {t("settings.theme")}
          <select
            // biome-ignore lint/a11y/noAutofocus: a modal dialog focuses its first control (WAI-ARIA dialog pattern).
            autoFocus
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
    </dialog>
  );
}
