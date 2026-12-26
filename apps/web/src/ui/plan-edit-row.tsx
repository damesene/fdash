import {
  type FileEditSummaryDto,
  formatPathText,
  formatSegmentDisplay,
  type OperationDto,
} from "@fdash-app/contracts";
import { CheckRow, Tag } from "@fdash-app/ui-kit";
import type { PlanNotice, PlanRow } from "@fdash-app/web-core";
import { useTranslation } from "react-i18next";
import type { Formatters } from "../features/panel/format.ts";
import { PlanEditDetails } from "./plan-edit-details.tsx";
import { operationText, shortChanges } from "./plan-texts.ts";

/** What may surprise is drawn to be noticed; the others are facts. */
const TONE: Readonly<Record<PlanNotice, "attention" | "neutral">> = {
  links: "attention",
  silent: "attention",
  takesFrom: "neutral",
  keepsTime: "neutral",
};

export interface PlanEditRowProps {
  readonly operation: Extract<OperationDto, { type: "writeFile" }>;
  readonly edit: FileEditSummaryDto;
  readonly row: PlanRow;
  /** The id of the heading above it, for the first row of a group. */
  readonly headingId: string | undefined;
  readonly formats: Pick<Formatters, "size">;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
  readonly opened: boolean;
  readonly onOpen: () => void;
}

/** The edit of a file on one line: what its group does not say of it, first what is not as in the others. */
export function PlanEditRow({ operation, edit, row, headingId, formats, ...control }: PlanEditRowProps) {
  const { t } = useTranslation();
  const { checked, disabled, onCheckedChange, opened, onOpen } = control;
  const name = operation.path.segments.at(-1);
  const text = name === undefined ? formatPathText(operation.path) : formatSegmentDisplay(name);
  const parts = [
    row.differing.length === 0 ? null : (
      <span key="differs" className="font-semibold text-job-partial-fg">
        {t("plugins.edit.differs", { changes: shortChanges(t, row.differing) })}
      </span>
    ),
    row.lacking.length === 0 ? null : t("plugins.edit.lacks", { labels: row.lacking.join(", ") }),
    row.own.length === 0 ? null : shortChanges(t, row.own),
  ].filter((part) => part !== null);
  return (
    <CheckRow
      label={operationText(t, operation)}
      text={text}
      describedBy={headingId}
      checked={checked}
      disabled={disabled}
      onCheckedChange={onCheckedChange}
      {...(parts.length === 0
        ? {}
        : { summary: parts.flatMap((part, at) => (at === 0 ? [part] : [" · ", part])) })}
      {...(row.notices.length === 0
        ? {}
        : {
            marks: row.notices.map((notice) => (
              <Tag key={notice} text={t(`plugins.notice.${notice}`)} tone={TONE[notice]} />
            )),
          })}
      details={{
        label: t("plugins.edit.details", { name: text }),
        open: opened,
        onToggle: onOpen,
        content: <PlanEditDetails edit={edit} newSize={operation.size} formats={formats} />,
      }}
    />
  );
}
