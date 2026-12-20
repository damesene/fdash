import { ActionBar, type MenuAnchor } from "@fdash/ui-kit";
import { useTranslation } from "react-i18next";
import { actionBarButtons } from "../../app-shell-parts.ts";
import type { BarModel } from "../layout-props.ts";

/**
 * The action bar under the shown tab (brief 11.7 item 7): `actionBarItems` (web-core) as icon
 * buttons, or Done, the selected count and the selection's actions in selection mode. Buttons run
 * commands by id; menus open the shell's menus.
 */
export function PhoneActionBar({ registry, context, hasDraft, selection, formats, run, onMenu }: BarModel) {
  const { t } = useTranslation();
  const menu = (kind: "sort" | "more" | "selection", anchor: MenuAnchor) => onMenu({ kind, anchor });
  return (
    <ActionBar
      label={t("actionBar.label")}
      buttons={actionBarButtons(t, registry, context, hasDraft)}
      onSelect={(key, anchor) => {
        if (key === "menu:sort") menu("sort", anchor);
        else if (key === "menu:more") menu("more", anchor);
        else run(key);
      }}
      {...(selection === null
        ? {}
        : {
            selection: {
              doneLabel: t("actionBar.done"),
              count: formats.count(selection.count),
              size: formats.size(selection.bytes),
              menuLabel: t("actionBar.selected", {
                count: selection.count,
                formatted: formats.count(selection.count),
                size: formats.size(selection.bytes),
              }),
              onDone: () => run("selection.clear"),
              onMenu: (anchor) => menu("selection", anchor),
            },
          })}
    />
  );
}
