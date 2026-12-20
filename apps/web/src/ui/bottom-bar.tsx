import { ActionBar, FunctionKeyBar, type MenuAnchor } from "@fdash/ui-kit";
import type { CommandRegistry, Keymap, Layout } from "@fdash/web-core";
import { useTranslation } from "react-i18next";
import type { Formatters } from "../features/panel/format.ts";
import { type AppContext, actionBarButtons, type ShellMenu } from "./app-shell-parts.ts";

/** Function keys shown in the bar; viewing arrives with plugins (M5). */
const FUNCTION_KEYS = [
  { commandId: "entry.rename", labelKey: "functionKeys.rename" },
  { commandId: "entry.view", labelKey: "functionKeys.view" },
  { commandId: "entry.copy", labelKey: "functionKeys.copy" },
  { commandId: "entry.move", labelKey: "functionKeys.move" },
  { commandId: "folder.create", labelKey: "functionKeys.newFolder" },
  { commandId: "entry.delete", labelKey: "functionKeys.delete" },
] as const;

export interface BottomBarProps {
  readonly layout: Layout;
  readonly keymap: Keymap;
  readonly registry: CommandRegistry<AppContext>;
  readonly context: AppContext;
  readonly hasDraft: boolean;
  /** What the shown tab has selected (items, and bytes of the selected files); `null`: nothing. */
  readonly selection: { readonly count: number; readonly bytes: number } | null;
  readonly formats: Formatters;
  readonly run: (commandId: string) => void;
  readonly onMenu: (menu: ShellMenu) => void;
}

/**
 * The bar under the panels: the function keys in the dual layout (brief 11.6), the action bar in
 * the single layout (brief 11.7 item 7). Both run commands by id; menus open the shell's menus.
 */
export function BottomBar(props: BottomBarProps) {
  const { layout, keymap, registry, context, run, onMenu } = props;
  const { t } = useTranslation();
  if (layout === "dual") {
    return (
      <FunctionKeyBar
        label={t("functionKeys.label")}
        keys={FUNCTION_KEYS.map(({ commandId, labelKey }) => ({
          commandId,
          key: keymap.chordsOf(commandId)[0] ?? "",
          label: t(labelKey),
          enabled: registry.isEnabled(commandId, context),
        }))}
        onRun={run}
      />
    );
  }
  const { selection, formats } = props;
  const menu = (kind: "sort" | "more" | "selection", anchor: MenuAnchor) => onMenu({ kind, anchor });
  return (
    <ActionBar
      label={t("actionBar.label")}
      buttons={actionBarButtons(t, registry, context, props.hasDraft)}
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
