import type { PlanDto } from "@fdash-app/contracts";
import { Checkbox, FilterChips, LongList } from "@fdash-app/ui-kit";
import { editOf, isPlanRowIn, type PlanFilterId, planFilters, planRows } from "@fdash-app/web-core";
import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Formatters } from "../features/panel/format.ts";
import { PlanEditRow } from "./plan-edit-row.tsx";
import { PlanGroupHeading } from "./plan-group-heading.tsx";
import { filterText, operationText } from "./plan-texts.ts";

const ALL = "all";
/** Filters that lead to what may be wrong, or does more than it seems to. */
const ATTENTION: ReadonlySet<string> = new Set<PlanFilterId>(["links", "differs", "silent"]);

export interface PlanOperationListProps {
  readonly plan: PlanDto;
  readonly formats: Pick<Formatters, "size">;
  /** The indexes of the operations that are not ticked. */
  readonly excluded: ReadonlySet<number>;
  readonly onToggle: (index: number, checked: boolean) => void;
  readonly disabled: boolean;
}

/**
 * The operations of a plan with a checkbox each. Edits of files take one line, by folder and with what they have in
 * common said once; an arrow opens the rest. Above the list stands how many operations need a look, and a press
 * shows only those.
 */
export function PlanOperationList({ plan, formats, excluded, onToggle, disabled }: PlanOperationListProps) {
  const { t } = useTranslation();
  const id = useId();
  const rows = useMemo(() => planRows(plan), [plan]);
  const filters = useMemo(() => planFilters(plan, rows), [plan, rows]);
  const [chosen, setChosen] = useState<string>(ALL);
  const [opened, setOpened] = useState<ReadonlySet<number>>(new Set());
  const shown = useMemo(() => {
    const filter = filters.find((each) => each.id === chosen);
    return filter === undefined ? rows : rows.filter((row) => isPlanRowIn(plan, row, filter.id));
  }, [plan, rows, filters, chosen]);
  const open = (index: number) =>
    setOpened((current) => {
      const next = new Set(current);
      if (!next.delete(index)) next.add(index);
      return next;
    });
  return (
    <>
      {filters.length === 0 ? null : (
        <FilterChips
          label={t("plugins.filter.label")}
          chips={[
            { id: ALL, text: filterText(t, ALL, rows.length) },
            ...filters.map((filter) => ({
              id: filter.id,
              text: filterText(t, filter.id, filter.count),
              tone: ATTENTION.has(filter.id) ? ("attention" as const) : ("plain" as const),
            })),
          ]}
          value={chosen}
          onSelect={setChosen}
        />
      )}
      <LongList
        // Another list, from its start.
        key={chosen}
        label={t("plugins.planOperations", { count: shown.length })}
        count={shown.length}
        renderItem={(at) => {
          const row = shown[at];
          const operation = row === undefined ? undefined : plan.operations[row.index];
          if (row === undefined || operation === undefined) return null;
          const edit = editOf(operation);
          const control = {
            checked: !excluded.has(row.index),
            disabled,
            onCheckedChange: (checked: boolean) => onToggle(row.index, checked),
          };
          if (operation.type !== "writeFile" || edit === undefined)
            return <Checkbox label={operationText(t, operation)} {...control} />;
          const group = row.group === shown[at - 1]?.group ? undefined : row.group;
          const headingId = group === undefined ? undefined : `${id}-${row.index}`;
          return (
            <>
              {group === undefined || headingId === undefined ? null : (
                <PlanGroupHeading id={headingId} group={group} />
              )}
              <PlanEditRow
                {...{ operation, edit, row, headingId, formats }}
                {...control}
                opened={opened.has(row.index)}
                onOpen={() => open(row.index)}
              />
            </>
          );
        }}
      />
    </>
  );
}
