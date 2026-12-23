import type { UserSettingsDto } from "@fdash-app/contracts";
import { AttentionDot, Button, Checkbox, Dialog, Field, FieldGroup, Select } from "@fdash-app/ui-kit";
import { type DeviceSettings, ENABLED_MODULES, moduleSetting, withModuleSetting } from "@fdash-app/web-core";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { SettingsDraft } from "../features/settings/settings-draft.ts";
import type { SettingsPatch } from "../features/settings/use-settings.ts";

export interface SettingsDialogProps {
  readonly settings: UserSettingsDto;
  /** Settings of this device only (layout, input, where swiped tabs start; brief 11.3). */
  readonly deviceSettings: DeviceSettings;
  readonly saving: boolean;
  /** Saves the personal settings changed (`patch`, maybe empty) and this device's settings. */
  readonly onSave: (patch: SettingsPatch, device: DeviceSettings) => void;
  readonly onClose: () => void;
  /** Leaves this dialog for the keyboard shortcuts page, handing over the unsaved edits. */
  readonly onOpenShortcuts: (draft: SettingsDraft) => void;
  /** Opens the plugins page (brief 11.11); `pluginsAttention` says what waits there (a dot). */
  readonly onOpenPlugins: (draft: SettingsDraft) => void;
  readonly pluginsAttention?: string;
  /** Opens the read-only file types page (OQ-11), handing over the unsaved edits. */
  readonly onOpenFileTypes: (draft: SettingsDraft) => void;
  /** Leaves this dialog for the action bar page, handing over the unsaved edits. */
  readonly onOpenActionBar: (draft: SettingsDraft) => void;
  /** Unsaved edits to show again (back from the keyboard shortcuts or action bar page). */
  readonly draft?: SettingsDraft;
}

/**
 * Personal settings stored on the server (brief 13), sent as a patch of the fields changed, and
 * this device's layout and input settings, stored in the browser.
 */
export function SettingsDialog({
  settings: live,
  deviceSettings,
  saving,
  onSave,
  onClose,
  onOpenShortcuts,
  onOpenPlugins,
  pluginsAttention,
  onOpenFileTypes,
  onOpenActionBar,
  draft,
}: SettingsDialogProps) {
  const { t } = useTranslation();
  // The patch holds what the user changed since opening the dialog, compared with what it showed
  // then: settings changed elsewhere meanwhile (they arrive live) must not be sent back as changes.
  const [settings] = useState(draft?.shown ?? live);
  const [theme, setTheme] = useState(draft?.theme ?? settings.theme);
  const [dateFormat, setDateFormat] = useState(draft?.dateFormat ?? settings.dateFormat);
  const [sizeFormat, setSizeFormat] = useState(draft?.sizeFormat ?? settings.sizeFormat);
  const [showHidden, setShowHidden] = useState(draft?.showHidden ?? settings.showHidden);
  const [device, setDevice] = useState(draft?.device ?? deviceSettings);
  const current: SettingsDraft = { shown: settings, theme, dateFormat, sizeFormat, showHidden, device };
  const deviceChanged =
    device.layout !== deviceSettings.layout ||
    device.input !== deviceSettings.input ||
    device.newTabStart !== deviceSettings.newTabStart ||
    device.density !== deviceSettings.density ||
    device.mouseSelection !== deviceSettings.mouseSelection ||
    device.rightButton !== deviceSettings.rightButton ||
    device.touchDrop !== deviceSettings.touchDrop ||
    ENABLED_MODULES.deviceSettings.some(
      ({ moduleId, key }) =>
        moduleSetting(device, moduleId, key) !== moduleSetting(deviceSettings, moduleId, key),
    );
  const patch: SettingsPatch = {
    ...(theme === settings.theme ? {} : { theme }),
    ...(dateFormat === settings.dateFormat ? {} : { dateFormat }),
    ...(sizeFormat === settings.sizeFormat ? {} : { sizeFormat }),
    ...(showHidden === settings.showHidden ? {} : { showHidden }),
  };

  return (
    <Dialog
      title={t("settings.title")}
      onClose={onClose}
      onSubmit={() => onSave(patch, device)}
      actions={
        <>
          <Button onClick={onClose}>{t("settings.cancel")}</Button>
          <Button
            type="submit"
            variant="primary"
            disabled={saving || (Object.keys(patch).length === 0 && !deviceChanged)}
          >
            {t("settings.save")}
          </Button>
        </>
      }
    >
      <Field label={t("settings.theme")}>
        <Select
          data-autofocus
          value={theme}
          onChange={(event) => setTheme(event.target.value as typeof theme)}
        >
          <option value="system">{t("settings.themeSystem")}</option>
          <option value="light">{t("settings.themeLight")}</option>
          <option value="dark">{t("settings.themeDark")}</option>
        </Select>
      </Field>
      <Field label={t("settings.dateFormat")}>
        <Select
          value={dateFormat}
          onChange={(event) => setDateFormat(event.target.value as typeof dateFormat)}
        >
          <option value="locale">{t("settings.dateLocale")}</option>
          <option value="iso">{t("settings.dateIso")}</option>
        </Select>
      </Field>
      <Field label={t("settings.sizeFormat")}>
        <Select
          value={sizeFormat}
          onChange={(event) => setSizeFormat(event.target.value as typeof sizeFormat)}
        >
          <option value="binary">{t("settings.sizeBinary")}</option>
          <option value="decimal">{t("settings.sizeDecimal")}</option>
        </Select>
      </Field>
      <Checkbox label={t("settings.showHidden")} checked={showHidden} onCheckedChange={setShowHidden} />
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => onOpenShortcuts(current)}>{t("shortcuts.open")}</Button>
        <Button onClick={() => onOpenActionBar(current)}>{t("actionBarSettings.open")}</Button>
        <Button
          onClick={() => onOpenPlugins(current)}
          {...(pluginsAttention === undefined ? {} : { "aria-description": pluginsAttention })}
        >
          {t("plugins.open")}
          {pluginsAttention === undefined ? null : <AttentionDot className="ml-1" />}
        </Button>
        <Button onClick={() => onOpenFileTypes(current)}>{t("fileTypes.open")}</Button>
      </div>
      <FieldGroup label={t("settings.device")} boxed>
        {/* The feature modules' settings of this device (ADR-0031), in module order. */}
        {ENABLED_MODULES.deviceSettings.map(({ moduleId, key, labelKey }) => (
          <Checkbox
            key={`${moduleId}.${key}`}
            label={t(labelKey)}
            checked={moduleSetting(device, moduleId, key)}
            onCheckedChange={(value) => setDevice(withModuleSetting(device, moduleId, key, value))}
          />
        ))}
        <Field label={t("settings.layout")}>
          <Select
            value={device.layout}
            onChange={(event) =>
              setDevice({ ...device, layout: event.target.value as DeviceSettings["layout"] })
            }
          >
            <option value="auto">{t("settings.layoutAuto")}</option>
            <option value="single">{t("settings.layoutSingle")}</option>
            <option value="dual">{t("settings.layoutDual")}</option>
          </Select>
        </Field>
        <Field label={t("settings.input")}>
          <Select
            value={device.input}
            onChange={(event) =>
              setDevice({ ...device, input: event.target.value as DeviceSettings["input"] })
            }
          >
            <option value="auto">{t("settings.inputAuto")}</option>
            <option value="touch">{t("settings.inputTouch")}</option>
            <option value="mouse">{t("settings.inputMouse")}</option>
          </Select>
        </Field>
        <Field label={t("settings.density")}>
          <Select
            value={device.density}
            onChange={(event) =>
              setDevice({ ...device, density: event.target.value as DeviceSettings["density"] })
            }
          >
            <option value="compact">{t("settings.densityCompact")}</option>
            <option value="comfortable">{t("settings.densityComfortable")}</option>
          </Select>
        </Field>
        <Field label={t("settings.mouseSelection")}>
          <Select
            value={device.mouseSelection}
            onChange={(event) =>
              setDevice({
                ...device,
                mouseSelection: event.target.value as DeviceSettings["mouseSelection"],
              })
            }
          >
            <option value="totalCommander">{t("settings.mouseTotalCommander")}</option>
            <option value="standard">{t("settings.mouseStandard")}</option>
          </Select>
        </Field>
        {/* Total Commander mode only: shown but disabled in Standard, so the dialog does not shift. */}
        <Field label={t("settings.rightButton")}>
          <Select
            value={device.rightButton}
            disabled={device.mouseSelection !== "totalCommander"}
            onChange={(event) =>
              setDevice({ ...device, rightButton: event.target.value as DeviceSettings["rightButton"] })
            }
          >
            <option value="marks">{t("settings.rightButtonMarks")}</option>
            <option value="menu">{t("settings.rightButtonMenu")}</option>
          </Select>
        </Field>
        <Field label={t("settings.newTabStart")}>
          <Select
            value={device.newTabStart}
            onChange={(event) =>
              setDevice({ ...device, newTabStart: event.target.value as DeviceSettings["newTabStart"] })
            }
          >
            <option value="currentFolder">{t("settings.newTabCurrent")}</option>
            <option value="homeRoot">{t("settings.newTabHome")}</option>
          </Select>
        </Field>
        <Field label={t("settings.touchDrop")}>
          <Select
            value={device.touchDrop}
            onChange={(event) =>
              setDevice({ ...device, touchDrop: event.target.value as DeviceSettings["touchDrop"] })
            }
          >
            <option value="ask">{t("settings.touchDropAsk")}</option>
            <option value="copy">{t("settings.touchDropCopy")}</option>
            <option value="move">{t("settings.touchDropMove")}</option>
          </Select>
        </Field>
      </FieldGroup>
    </Dialog>
  );
}
