import { useTranslation } from "react-i18next";
import type { DraftChoiceRequest } from "../features/clipboard/use-clipboard.ts";
import { ModalDialog } from "./modal-dialog.tsx";

export interface DraftChoiceDialogProps {
  readonly request: DraftChoiceRequest;
  readonly existingTitle: string;
  readonly onAnswer: (answer: "new" | "add" | null) => void;
}

/** Copying or cutting while a clipboard of the same kind exists (brief 11.5): new or add. */
export function DraftChoiceDialog({ request, existingTitle, onAnswer }: DraftChoiceDialogProps) {
  const { t } = useTranslation();
  return (
    <ModalDialog title={t("clipboard.choiceTitle")} onClose={() => onAnswer(null)}>
      <div className="fd-dialog-form">
        <p>
          {t(request.mode === "copy" ? "clipboard.choiceCopy" : "clipboard.choiceCut", {
            count: request.sources.length,
            existing: existingTitle,
          })}
        </p>
        <div className="fd-dialog-actions">
          <button type="button" onClick={() => onAnswer(null)}>
            {t("clipboard.cancel")}
          </button>
          <button type="button" onClick={() => onAnswer("add")}>
            {t("clipboard.addToExisting")}
          </button>
          <button type="button" data-autofocus onClick={() => onAnswer("new")}>
            {t("clipboard.newClipboard")}
          </button>
        </div>
      </div>
    </ModalDialog>
  );
}
