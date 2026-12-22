import { ActionBar, type MenuAnchor } from "@fdash-app/ui-kit";
import { MENU_OPENING_COMMANDS } from "@fdash-app/web-core";
import { useTranslation } from "react-i18next";
import { actionBarButtons } from "../../action-bar-buttons.ts";
import type { BarModel } from "../layout-props.ts";

/**
 * The action bar under the shown tab (brief 11.7 item 7): the user's list of the mode (web-core
 * `actionBarItems`) as icon buttons, as many as the bar measures room for, the rest in More; in
 * selection mode Done and the selected count come first. Buttons run commands by id; menus open
 * the shell's menus at their button.
 */
export function PhoneActionBar(props: BarModel) {
  const { registry, context, hasDraft, actionBar, selection, formats, run, onMenu } = props;
  const { t } = useTranslation();
  const menu = (kind: "sort" | "more" | "selection", anchor: MenuAnchor) => onMenu({ kind, anchor });
  const mode = selection === null ? "browsing" : "selection";
  return (
    <ActionBar
      label={t("actionBar.label")}
      buttons={actionBarButtons(t, registry, context, hasDraft, actionBar)}
      onSelect={(key, anchor) => {
        const opens = MENU_OPENING_COMMANDS[key];
        if (key === "menu:more") menu("more", anchor);
        else if (opens !== undefined) menu(opens, anchor);
        else run(key);
      }}
      onSlotsChange={(slots) => actionBar.report(mode, slots)}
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
