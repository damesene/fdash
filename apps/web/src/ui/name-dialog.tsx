import { Button, Dialog, Field, FormError, Input } from "@fdash/ui-kit";
import { useState } from "react";
import { useTranslation } from "react-i18next";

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
    <Dialog
      title={title}
      onClose={onClose}
      busy={busy}
      onSubmit={() => {
        if (usable && !busy) onConfirm(name.trim());
      }}
      actions={
        <>
          <Button onClick={onClose}>{t("tabSets.cancel")}</Button>
          <Button type="submit" variant="primary" disabled={!usable || busy}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <Field label={t("tabSets.name")}>
        <Input
          data-autofocus
          value={name}
          readOnly={busy}
          autoComplete="off"
          onChange={(event) => setName(event.target.value)}
        />
      </Field>
      {error === null ? null : <FormError>{error}</FormError>}
    </Dialog>
  );
}
