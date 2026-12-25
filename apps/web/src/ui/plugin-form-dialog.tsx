import { Button, FormFields, Modal } from "@fdash-app/ui-kit";
import { useTranslation } from "react-i18next";
import { formItems } from "../features/plugins/form-items.ts";
import {
  type OpenPluginForm,
  type PluginFormHandlers,
  usePluginForm,
} from "../features/plugins/use-plugin-form.ts";

export interface PluginFormDialogProps extends PluginFormHandlers {
  readonly shown: OpenPluginForm;
}

/**
 * A form a plugin command opened (brief 8.6), drawn from its schema: a dialog at the pointer's
 * size on fine input, a sheet on coarse input (the ui-kit `Modal` decides). OK sends the answer,
 * which the core checks again; Cancel and Escape close the form unanswered.
 */
export function PluginFormDialog({ shown, ...handlers }: PluginFormDialogProps) {
  const { t } = useTranslation();
  const form = usePluginForm(shown, t, handlers);
  return (
    <Modal
      title={shown.form.title}
      onClose={form.cancel}
      unasked={shown.unasked}
      actions={
        <>
          <Button onClick={form.cancel}>{t("pluginForms.cancel")}</Button>
          <Button variant="primary" disabled={form.sending} onClick={() => void form.submit()}>
            {t("pluginForms.ok")}
          </Button>
        </>
      }
    >
      <FormFields
        fields={formItems(t, form.fields, form.problems)}
        values={form.draft}
        onChange={form.change}
      />
    </Modal>
  );
}
