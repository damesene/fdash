import { AddList, Button, Dialog, FieldGroup, type IconSource, ReorderList } from "@fdash/ui-kit";
import {
  ACTION_BAR_MODES,
  type ActionBarMode,
  type ActionBarOrder,
  actionBarCandidates,
  addToActionBar,
  DEFAULT_ACTION_BAR_ORDER,
  encodeActionBarOrder,
  isPluginCommandId,
  moreStartsAt,
  presentActionBarList,
  removeFromActionBar,
  reorderPresentActionBar,
  sameActionBarOrder,
  shownOnBar,
} from "@fdash/web-core";
import { useState } from "react";
import { useTranslation } from "react-i18next";

export interface ActionBarDialogProps {
  /** The user's lists now (decoded). */
  readonly order: ActionBarOrder;
  /** The bar's button slots per mode on this device (measured, or estimated from the width). */
  readonly slots: Readonly<Record<ActionBarMode, number>>;
  /** Whether a clipboard draft exists (Paste shows on the bar only then). */
  readonly hasDraft: boolean;
  /** The title of a command. */
  readonly titleOf: (commandId: string) => string;
  /** The icon of a command. */
  readonly iconOf: (commandId: string) => IconSource;
  /**
   * Plugin commands the user may add to the lists (web-core `pluginBarCommandIds`, enabled plugins
   * only). A plugin command in a list that is not registered now (its plugin is disabled or
   * uninstalled) is not shown but keeps its place.
   */
  readonly pluginCommandIds: readonly string[];
  /** Whether a command is registered now (a plugin command: its plugin is enabled). */
  readonly registered: (commandId: string) => boolean;
  readonly saving: boolean;
  /** Stores the lists in the user settings (`actionBar`; the default order stored empty). */
  readonly onSave: (stored: { browsing: string[]; selection: string[] }) => void;
  readonly onClose: () => void;
}

/**
 * The "Action bar" settings page (owner decision 2026-12-20): the two lists of the phone's action
 * bar, reordered by dragging or with Move up and Move down; a line marks which items this screen
 * shows as icons and which go to More. Plugin commands can be added under each list and removed
 * again (owner 2026-12-21). The model is web-core's (`action-bar-order.ts`, `action-bar-plugins.ts`).
 */
export function ActionBarDialog({
  order: saved,
  slots,
  hasDraft,
  titleOf,
  iconOf,
  pluginCommandIds,
  registered,
  saving,
  onSave,
  onClose,
}: ActionBarDialogProps) {
  const { t } = useTranslation();
  const [order, setOrder] = useState(saved);
  const item = (id: string) => ({ id, label: titleOf(id), icon: iconOf(id) });
  const list = (mode: ActionBarMode) => {
    const shown = presentActionBarList(order[mode], registered);
    return (
      <FieldGroup key={mode} label={t(`actionBarSettings.${mode}`)} boxed>
        <ReorderList
          label={t(`actionBarSettings.${mode}`)}
          items={shown.map((id) => ({ ...item(id), removable: isPluginCommandId(id) }))}
          onMove={(from, to) =>
            setOrder((current) => reorderPresentActionBar(current, mode, registered, from, to))
          }
          moveUpLabel={(label) => t("actionBarSettings.moveUp", { item: label })}
          moveDownLabel={(label) => t("actionBarSettings.moveDown", { item: label })}
          remove={{
            label: (label) => t("actionBarSettings.remove", { item: label }),
            onRemove: (index) => {
              const id = shown[index];
              if (id !== undefined) setOrder((current) => removeFromActionBar(current, mode, id));
            },
          }}
          divider={{
            index: moreStartsAt(shown, slots[mode], (id) => !shownOnBar(id, hasDraft)),
            above: t("actionBarSettings.icons"),
            below: t("actionBarSettings.more"),
          }}
        />
        <AddList
          label={t("actionBarSettings.pluginCommands")}
          items={actionBarCandidates(order, mode, pluginCommandIds).map(item)}
          addLabel={(label) => t("actionBarSettings.add", { item: label })}
          onAdd={(id) => setOrder((current) => addToActionBar(current, mode, id))}
        />
      </FieldGroup>
    );
  };
  return (
    <Dialog
      title={t("actionBarSettings.title")}
      onClose={onClose}
      onSubmit={() => onSave(encodeActionBarOrder(order))}
      actions={
        <>
          <Button
            className="mr-auto"
            disabled={sameActionBarOrder(order, DEFAULT_ACTION_BAR_ORDER)}
            onClick={() => setOrder(DEFAULT_ACTION_BAR_ORDER)}
          >
            {t("actionBarSettings.reset")}
          </Button>
          <Button onClick={onClose}>{t("actionBarSettings.cancel")}</Button>
          <Button type="submit" variant="primary" disabled={saving || sameActionBarOrder(order, saved)}>
            {t("actionBarSettings.save")}
          </Button>
        </>
      }
    >
      <p className="m-0 text-muted-fg">{t("actionBarSettings.help")}</p>
      {ACTION_BAR_MODES.map(list)}
    </Dialog>
  );
}
