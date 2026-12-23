import {
  AddList,
  Button,
  Dialog,
  FieldGroup,
  Glyph,
  Icon,
  IconButton,
  type IconSource,
  SortableList,
} from "@fdash-app/ui-kit";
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
} from "@fdash-app/web-core";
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
 * bar, reordered by the handle before each item (ui-kit `SortableList`, owner decision 2026-12-22:
 * dragged with a mouse or a finger, or moved with the keyboard, like the bookmarks); a line marks
 * which items this screen shows as icons and which go to More. Plugin commands can be added under each list and removed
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
        <SortableList
          label={t(`actionBarSettings.${mode}`)}
          items={shown.map((id) => {
            const { label, icon } = item(id);
            return {
              id,
              label,
              content: (
                <>
                  <Glyph source={icon} className="size-(--fd-icon-size) shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{label}</span>
                  {isPluginCommandId(id) ? (
                    <IconButton
                      label={t("actionBarSettings.remove", { item: label })}
                      variant="ghost"
                      onClick={() => setOrder((current) => removeFromActionBar(current, mode, id))}
                    >
                      <Icon name="remove" />
                    </IconButton>
                  ) : null}
                </>
              ),
            };
          })}
          onMove={(id, to) =>
            setOrder((current) => reorderPresentActionBar(current, mode, registered, shown.indexOf(id), to))
          }
          strings={{
            handle: (label) => t("actionBarSettings.sort.handle", { item: label }),
            instructions: t("actionBarSettings.sort.instructions"),
            pickedUp: (label, position, count) =>
              t("actionBarSettings.sort.pickedUp", { item: label, position, count }),
            movedTo: (label, position, count) =>
              t("actionBarSettings.sort.movedTo", { item: label, position, count }),
            dropped: (label, position, count) =>
              t("actionBarSettings.sort.dropped", { item: label, position, count }),
            cancelled: (label, position, count) =>
              t("actionBarSettings.sort.cancelled", { item: label, position, count }),
            move: {
              label: (label) => t("actionBarSettings.sort.handle", { item: label }),
              up: t("sortMenu.up"),
              down: t("sortMenu.down"),
              top: t("sortMenu.top"),
              bottom: t("sortMenu.bottom"),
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
