import type { ScreenElementOf, ScreenRow } from "@fdash-app/contracts";
import { Menu, type MenuAnchor } from "@fdash-app/ui-kit";
import { elementOf } from "@fdash-app/web-core";
import { useTranslation } from "react-i18next";
import { useDrawing } from "./drawing.ts";

/** The menu of a row: its own buttons, then those for the selected rows. */
export function TableMenu(props: {
  readonly table: ScreenElementOf<"table">;
  readonly row: ScreenRow;
  readonly anchor: MenuAnchor;
  readonly onClose: () => void;
}) {
  const { table, row, anchor, onClose } = props;
  const { t } = useTranslation();
  const { view, press } = useDrawing();
  const own = (row.actions ?? []).map((button) => ({
    button,
    itemId: `row ${button.id}`,
    press: { id: table.id, row: row.key, action: button.id, button },
  }));
  const forSelected = (table.menu ?? []).flatMap((id) => {
    const button = elementOf(view.screen, id, "button");
    return button === undefined ? [] : [{ button, itemId: `all ${id}`, press: { id, button } }];
  });
  const items = [...own, ...forSelected];
  return (
    <Menu
      label={t("screens.rowActions")}
      anchor={anchor}
      items={items.map(({ itemId, button: { label, name, disabled, busy } }) => ({
        id: itemId,
        label: name ?? label,
        disabled: disabled === true || busy === true,
      }))}
      onSelect={(chosen) => {
        const item = items.find(({ itemId }) => itemId === chosen);
        if (item !== undefined) press(item.press);
      }}
      onClose={onClose}
    />
  );
}
