import { ChoiceList, FieldGroup } from "@fdash-app/ui-kit";
import type { PlacesSectionProps } from "../web-module.ts";
import type { TabSetsState } from "./tab-sets-state.ts";

export interface TabSetsSectionProps extends PlacesSectionProps {
  readonly runtime: TabSetsState;
}

/** The saved tab sets of the places view (brief 11.7 item 2): each opens in place of the open tabs. */
export function TabSetsSection({ runtime, done }: TabSetsSectionProps) {
  const { t, run } = runtime.host;
  return (
    <FieldGroup label={t("tabSets.section")}>
      {runtime.sets.length === 0 ? (
        <p className="m-0">{t("tabSets.none")}</p>
      ) : (
        <ChoiceList
          choices={runtime.sets.map((set) => ({
            id: set.id,
            label: set.value.name,
            onSelect: () => {
              done();
              run("tabSet.open", { targetItem: set.id });
            },
          }))}
        />
      )}
    </FieldGroup>
  );
}
