import { Button, Dialog, DialogActions } from "@fdash/ui-kit";
import { useTranslation } from "react-i18next";
import type { DraftChoiceRequest } from "../features/clipboard/use-clipboard.ts";

export interface DraftChoiceDialogProps {
  readonly request: DraftChoiceRequest;
  readonly existingTitle: string;
  readonly onAnswer: (answer: "new" | "add" | null) => void;
}

/** Copying or cutting while a clipboard of the same kind exists (brief 11.5): new or add. */
export function DraftChoiceDialog({ request, existingTitle, onAnswer }: DraftChoiceDialogProps) {
  const { t } = useTranslation();
  return (
    <Dialog title={t("clipboard.choiceTitle")} onClose={() => onAnswer(null)}>
      <div className="grid gap-3">
        <p>
          {t(request.mode === "copy" ? "clipboard.choiceCopy" : "clipboard.choiceCut", {
            count: request.sources.length,
            existing: existingTitle,
          })}
        </p>
        <DialogActions>
          <Button onClick={() => onAnswer(null)}>{t("clipboard.cancel")}</Button>
          <Button onClick={() => onAnswer("add")}>{t("clipboard.addToExisting")}</Button>
          <Button variant="primary" data-autofocus onClick={() => onAnswer("new")}>
            {t("clipboard.newClipboard")}
          </Button>
        </DialogActions>
      </div>
    </Dialog>
  );
}
