import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ModalDialog } from "./modal-dialog.tsx";

export interface NameDialogProps {
  readonly title: string;
  readonly confirmLabel: string;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onConfirm: (name: string) => void;
  readonly onClose: () => void;
}

/** Asks for a name (saving the open tabs as a set). */
export function NameDialog({ title, confirmLabel, busy, error, onConfirm, onClose }: NameDialogProps) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const usable = name.trim() !== "" && name.trim().length <= 200;
  return (
    <ModalDialog title={title} onClose={onClose}>
      <form
        className="fd-dialog-form"
        aria-busy={busy}
        onSubmit={(event) => {
          event.preventDefault();
          if (usable && !busy) onConfirm(name.trim());
        }}
      >
        <label>
          {t("tabSets.name")}
          <input
            data-autofocus
            value={name}
            readOnly={busy}
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        {error === null ? null : (
          <p role="alert" className="fd-dialog-error">
            {error}
          </p>
        )}
        <div className="fd-dialog-actions">
          <button type="button" onClick={onClose}>
            {t("tabSets.cancel")}
          </button>
          <button type="submit" disabled={!usable || busy}>
            {confirmLabel}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}
