import type { ConflictResolutionDto, JobQuestionDto } from "@fdash/contracts";
import { Button, Checkbox, Dialog, DialogActions, FormError } from "@fdash/ui-kit";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Formatters } from "../features/panel/format.ts";

export interface ConflictDialogProps {
  readonly jobLabel: string;
  readonly question: JobQuestionDto;
  /** The paths of the question as the user reads them. */
  readonly sourceLabel: string;
  readonly targetLabel: string;
  readonly formats: Formatters;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onAnswer: (resolution: ConflictResolutionDto, applyToAll: boolean) => void;
  /**
   * Closes the dialog (Escape), also while an answer is on its way; the job keeps waiting unless
   * the answer reached it, and the jobs drawer offers to answer later.
   */
  readonly onClose: () => void;
}

/** A running job found an existing item and asks what to do (brief 9, conflict policy `ask`). */
export function ConflictDialog(props: ConflictDialogProps) {
  const { question, formats } = props;
  const { t } = useTranslation();
  const [applyToAll, setApplyToAll] = useState(false);
  const describe = (size: number | undefined, mtime: number | undefined) =>
    [size === undefined ? null : formats.size(size), mtime === undefined ? null : formats.date(mtime)]
      .filter((part) => part !== null)
      .join(", ");
  return (
    <Dialog title={t("conflict.title")} onClose={props.onClose}>
      <div className="grid gap-3">
        <p>{t("conflict.question", { job: props.jobLabel, target: props.targetLabel })}</p>
        <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
          <dt>{t("conflict.existing")}</dt>
          <dd className="m-0">{describe(question.targetSize, question.targetMtimeMs)}</dd>
          <dt>{t("conflict.incoming", { source: props.sourceLabel })}</dt>
          <dd className="m-0">{describe(question.sourceSize, question.sourceMtimeMs)}</dd>
        </dl>
        <Checkbox label={t("conflict.applyToAll")} checked={applyToAll} onCheckedChange={setApplyToAll} />
        {props.error === null ? null : <FormError>{props.error}</FormError>}
        <DialogActions>
          {(["skip", "rename", "overwrite"] as const).map((resolution, index) => (
            <Button
              key={resolution}
              disabled={props.busy}
              // The safest answer (skip) takes focus.
              data-autofocus={index === 0 ? "" : undefined}
              onClick={() => props.onAnswer(resolution, applyToAll)}
            >
              {t(`conflict.${resolution}`)}
            </Button>
          ))}
        </DialogActions>
      </div>
    </Dialog>
  );
}
