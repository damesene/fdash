import { ActionBar, FunctionKeyBar } from "@fdash/ui-kit";
import type { CommandRegistry, Keymap, Layout } from "@fdash/web-core";
import { useTranslation } from "react-i18next";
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
  readonly run: (commandId: string) => void;
  readonly onMenu: (menu: ShellMenu) => void;
}

/**
 * The bar under the panels: the function keys in the dual layout (brief 11.6), the action bar in
 * the single layout (brief 11.7 item 7). Both run commands by id.
 */
export function BottomBar({ layout, keymap, registry, context, hasDraft, run, onMenu }: BottomBarProps) {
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
  return (
    <ActionBar
      label={t("actionBar.label")}
      buttons={actionBarButtons(t, registry, context, hasDraft)}
      onSelect={(key) => {
        if (key === "menu:more") onMenu({ kind: "more" });
        else if (key === "menu:sortAndView") onMenu({ kind: "sortAndView" });
        else run(key);
      }}
    />
  );
}
