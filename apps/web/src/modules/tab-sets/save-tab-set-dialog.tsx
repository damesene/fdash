import { Button, Dialog, Field, FormError, Input } from "@fdash-app/ui-kit";
import { useState } from "react";
import type { TabSetsState } from "./tab-sets-state.ts";

/** Asks for the name of a new tab set and saves the open tabs under it. */
export function SaveTabSetDialog({ runtime }: { readonly runtime: TabSetsState }) {
  const { t } = runtime.host;
  const saving = runtime.saving;
  const [name, setName] = useState("");
  if (saving === null) return null;
  const usable = name.trim() !== "" && name.trim().length <= 200;
  return (
    <Dialog
      title={t("tabSets.saveTitle")}
      onClose={() => runtime.closeSave()}
      busy={saving.busy}
      onSubmit={() => {
        if (usable && !saving.busy) runtime.save(name.trim());
      }}
      actions={
        <>
          <Button onClick={() => runtime.closeSave()}>{t("tabSets.cancel")}</Button>
          <Button type="submit" variant="primary" disabled={!usable || saving.busy}>
            {t("tabSets.save")}
          </Button>
        </>
      }
    >
      <Field label={t("tabSets.name")}>
        <Input
          data-autofocus
          value={name}
          readOnly={saving.busy}
          autoComplete="off"
          onChange={(event) => setName(event.target.value)}
        />
      </Field>
      {saving.error === null ? null : <FormError>{saving.error}</FormError>}
    </Dialog>
  );
}
