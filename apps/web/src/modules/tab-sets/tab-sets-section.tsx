import { ChoiceList, FieldGroup } from "@fdash-app/ui-kit";
import type { PlacesSectionProps } from "../web-module.ts";
import { tabSetChoices } from "./tab-set-row-items.ts";
import type { TabSetsState } from "./tab-sets-state.ts";

export interface TabSetsSectionProps extends PlacesSectionProps {
  readonly runtime: TabSetsState;
}

/**
 * The saved tab sets of the places view (brief 11.7 item 2), the same rows as the menu "Tab
 * sets…": each opens in place of the unlocked tabs, its "+" adds its tabs.
 */
export function TabSetsSection({ runtime, done }: TabSetsSectionProps) {
  const { t } = runtime.host;
  return (
    <FieldGroup label={t("tabSets.section")}>
      {runtime.sets.length === 0 ? (
        <p className="m-0">{t("tabSets.none")}</p>
      ) : (
        <ChoiceList choices={tabSetChoices(runtime, done)} />
      )}
    </FieldGroup>
  );
}
