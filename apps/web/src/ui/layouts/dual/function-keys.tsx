import { FunctionKeyBar } from "@fdash-app/ui-kit";
import { functionKeyItems } from "@fdash-app/web-core";
import { useTranslation } from "react-i18next";
import { commandView } from "../../command-icon.ts";
import type { BarModel } from "../layout-props.ts";

/**
 * The function-key bar under the panels (brief 11.6): `functionKeyItems` with their keys and their
 * commands' icons.
 */
export function FunctionKeys({ keymap, registry, context, run }: BarModel) {
  const { t } = useTranslation();
  return (
    <FunctionKeyBar
      label={t("functionKeys.label")}
      keys={functionKeyItems((id) => registry.isEnabled(id, context)).map((item) => ({
        id: item.commandId,
        key: keymap.chordsOf(item.commandId)[0] ?? "",
        label: t(item.labelKey),
        icon: commandView(t, registry, item.commandId, context).icon,
        enabled: item.enabled,
      }))}
      onSelect={run}
    />
  );
}
