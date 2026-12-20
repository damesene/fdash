import type { ConflictResolutionDto, JobQuestionDto } from "@fdash/contracts";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Formatters } from "../features/panel/format.ts";
import { ModalDialog } from "./modal-dialog.tsx";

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
    <ModalDialog title={t("conflict.title")} onClose={props.onClose}>
      <div className="fd-dialog-form">
        <p>{t("conflict.question", { job: props.jobLabel, target: props.targetLabel })}</p>
        <dl className="fd-conflict">
          <dt>{t("conflict.existing")}</dt>
          <dd>{describe(question.targetSize, question.targetMtimeMs)}</dd>
          <dt>{t("conflict.incoming", { source: props.sourceLabel })}</dt>
          <dd>{describe(question.sourceSize, question.sourceMtimeMs)}</dd>
        </dl>
        <label className="fd-checkbox">
          <input
            type="checkbox"
            checked={applyToAll}
            onChange={(event) => setApplyToAll(event.target.checked)}
          />
          {t("conflict.applyToAll")}
        </label>
        {props.error === null ? null : (
          <p role="alert" className="fd-dialog-error">
            {props.error}
          </p>
        )}
        <div className="fd-dialog-actions">
          {(["skip", "rename", "overwrite"] as const).map((resolution, index) => (
            <button
              key={resolution}
              type="button"
              disabled={props.busy}
              // The safest answer (skip) takes focus.
              data-autofocus={index === 0 ? "" : undefined}
              onClick={() => props.onAnswer(resolution, applyToAll)}
            >
              {t(`conflict.${resolution}`)}
            </button>
          ))}
        </div>
      </div>
    </ModalDialog>
  );
}
