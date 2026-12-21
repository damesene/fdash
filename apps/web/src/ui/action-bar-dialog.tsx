import { Button, Dialog, DialogActions, FieldGroup, type IconSource, ReorderList } from "@fdash/ui-kit";
import {
  ACTION_BAR_MODES,
  type ActionBarMode,
  type ActionBarOrder,
  DEFAULT_ACTION_BAR_ORDER,
  encodeActionBarOrder,
  moreStartsAt,
  reorderActionBar,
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
  readonly saving: boolean;
  /** Stores the lists in the user settings (`actionBar`; the default order stored empty). */
  readonly onSave: (stored: { browsing: string[]; selection: string[] }) => void;
  readonly onClose: () => void;
}

/**
 * The "Action bar" settings page (owner decision 2026-12-20): the two lists of the phone's action
 * bar, reordered by dragging or with Move up and Move down; a line marks which items this screen
 * shows as icons and which go to More. The model is web-core's (`action-bar-order.ts`).
 */
export function ActionBarDialog({
  order: saved,
  slots,
  hasDraft,
  titleOf,
  iconOf,
  saving,
  onSave,
  onClose,
}: ActionBarDialogProps) {
  const { t } = useTranslation();
  const [order, setOrder] = useState(saved);
  const list = (mode: ActionBarMode) => (
    <FieldGroup key={mode} label={t(`actionBarSettings.${mode}`)} boxed>
      <ReorderList
        label={t(`actionBarSettings.${mode}`)}
        items={order[mode].map((id) => ({ id, label: titleOf(id), icon: iconOf(id) }))}
        onMove={(from, to) => setOrder((current) => reorderActionBar(current, mode, from, to))}
        moveUpLabel={(item) => t("actionBarSettings.moveUp", { item })}
        moveDownLabel={(item) => t("actionBarSettings.moveDown", { item })}
        divider={{
          index: moreStartsAt(order[mode], slots[mode], (id) => !shownOnBar(id, hasDraft)),
          above: t("actionBarSettings.icons"),
          below: t("actionBarSettings.more"),
        }}
      />
    </FieldGroup>
  );
  return (
    <Dialog title={t("actionBarSettings.title")} onClose={onClose}>
      <form
        className="grid min-w-0 gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          onSave(encodeActionBarOrder(order));
        }}
      >
        <p className="m-0 text-muted-fg">{t("actionBarSettings.help")}</p>
        {ACTION_BAR_MODES.map(list)}
        <DialogActions>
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
        </DialogActions>
      </form>
    </Dialog>
  );
}
