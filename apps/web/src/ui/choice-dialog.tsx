import { Button, Dialog, DialogActions, FormError } from "@fdash/ui-kit";
import { useTranslation } from "react-i18next";

export interface ChoiceDialogProps {
  readonly jobLabel: string;
  readonly title: string;
  readonly message: string;
  readonly choices: readonly { readonly id: string; readonly label: string }[];
  /** The choice that takes focus; the first one when absent. */
  readonly defaultChoice?: string | undefined;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onChoose: (choice: string) => void;
  /** Closes the dialog; the job keeps waiting and the jobs list offers to answer later. */
  readonly onClose: () => void;
}

/** A plugin task asks the user to pick one of a few choices (WIT `job.ask`). */
export function ChoiceDialog(props: ChoiceDialogProps) {
  const { t } = useTranslation();
  const focused = props.defaultChoice ?? props.choices[0]?.id;
  return (
    <Dialog title={props.title} onClose={props.onClose}>
      <div className="grid gap-3">
        <p>{t("choice.asks", { job: props.jobLabel })}</p>
        <p className="whitespace-pre-line">{props.message}</p>
        {props.error === null ? null : <FormError>{props.error}</FormError>}
        <DialogActions>
          {props.choices.map((choice) => (
            <Button
              key={choice.id}
              disabled={props.busy}
              data-autofocus={choice.id === focused ? "" : undefined}
              onClick={() => props.onChoose(choice.id)}
            >
              {choice.label}
            </Button>
          ))}
        </DialogActions>
      </div>
    </Dialog>
  );
}
