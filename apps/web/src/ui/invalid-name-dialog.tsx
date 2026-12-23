import type { JobQuestionDto } from "@fdash-app/contracts";
import { Button, Checkbox, DetailList, Dialog, FormError } from "@fdash-app/ui-kit";
import { useState } from "react";
import { useTranslation } from "react-i18next";

export interface InvalidNameDialogProps {
  readonly jobLabel: string;
  readonly question: Extract<JobQuestionDto, { kind: "invalidName" }>;
  /** The paths and the suggested name as the user reads them. */
  readonly sourceLabel: string;
  readonly targetLabel: string;
  readonly suggestedName: string;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onAnswer: (resolution: "skip" | "rename", applyToAll: boolean) => void;
  /** Cancels the whole job. */
  readonly onCancelJob: () => void;
  /** Closes the dialog (Escape); the job keeps waiting and the jobs list offers to answer later. */
  readonly onClose: () => void;
}

/**
 * A copy or move would write a name the target cannot store (G45), found before anything was
 * written: skip the item, use the suggested name, or cancel the job.
 */
export function InvalidNameDialog(props: InvalidNameDialogProps) {
  const { question } = props;
  const { t } = useTranslation();
  const [applyToAll, setApplyToAll] = useState(false);
  return (
    <Dialog
      title={t("invalidName.title")}
      onClose={props.onClose}
      actions={[
        <Button
          key="skip"
          disabled={props.busy}
          // The safest answer (skip) takes focus.
          data-autofocus=""
          onClick={() => props.onAnswer("skip", applyToAll)}
        >
          {t("invalidName.skip")}
        </Button>,
        <Button key="rename" disabled={props.busy} onClick={() => props.onAnswer("rename", applyToAll)}>
          {t("invalidName.rename")}
        </Button>,
        <Button key="cancel" disabled={props.busy} onClick={props.onCancelJob}>
          {t("invalidName.cancelJob")}
        </Button>,
      ]}
    >
      <p>
        {t("invalidName.question", {
          job: props.jobLabel,
          target: props.targetLabel,
          reason: t(`invalidName.problem.${question.problem}`),
        })}
      </p>
      <DetailList
        items={[
          [t("invalidName.suggested"), props.suggestedName],
          [t("invalidName.from"), props.sourceLabel],
        ]}
      />
      <Checkbox label={t("invalidName.applyToAll")} checked={applyToAll} onCheckedChange={setApplyToAll} />
      {props.error === null ? null : <FormError>{props.error}</FormError>}
    </Dialog>
  );
}
