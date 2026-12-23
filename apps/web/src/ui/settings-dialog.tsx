import type { UserSettingsDto } from "@fdash-app/contracts";
import { AttentionDot, Button, Checkbox, FieldGroup, Modal } from "@fdash-app/ui-kit";
import {
  changedSettings,
  DEVICE_SETTING_FIELDS,
  type DeviceSettings,
  ENABLED_MODULES,
  moduleSetting,
  USER_SETTING_FIELDS,
  withModuleSetting,
} from "@fdash-app/web-core";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { SettingsDraft } from "../features/settings/settings-draft.ts";
import type { SettingsPatch } from "../features/settings/use-settings.ts";
import { SettingFieldControl } from "./setting-field.tsx";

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
  const [shown] = useState(draft?.shown ?? live);
  const [user, setUser] = useState(draft?.user ?? shown);
  const [device, setDevice] = useState(draft?.device ?? deviceSettings);
  const current: SettingsDraft = { shown, user, device };
  const deviceChanged =
    Object.keys(changedSettings(DEVICE_SETTING_FIELDS, deviceSettings, device)).length > 0 ||
    ENABLED_MODULES.deviceSettings.some(
      ({ moduleId, key }) =>
        moduleSetting(device, moduleId, key) !== moduleSetting(deviceSettings, moduleId, key),
    );
  const patch: SettingsPatch = changedSettings(USER_SETTING_FIELDS, shown, user);

  return (
    <Modal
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
      {USER_SETTING_FIELDS.map((field, index) => (
        <SettingFieldControl
          key={field.key}
          field={field}
          values={user}
          onChange={setUser}
          autoFocus={index === 0}
        />
      ))}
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
        {DEVICE_SETTING_FIELDS.map((field) => (
          <SettingFieldControl key={field.key} field={field} values={device} onChange={setDevice} />
        ))}
      </FieldGroup>
    </Modal>
  );
}
