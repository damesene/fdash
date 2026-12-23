import { Checkbox, Field, Select } from "@fdash-app/ui-kit";
import { type SettingField, settingValue, withSettingValue } from "@fdash-app/web-core";
import { useTranslation } from "react-i18next";

export interface SettingFieldControlProps<S> {
  readonly field: SettingField<S>;
  readonly values: S;
  readonly onChange: (values: S) => void;
  /** The dialog's first control takes the focus when it opens. */
  readonly autoFocus?: boolean;
}

/** One setting of a web-core settings table: a select for a choice, a checkbox for a toggle. */
export function SettingFieldControl<S>({ field, values, onChange, autoFocus }: SettingFieldControlProps<S>) {
  const { t } = useTranslation();
  const value = settingValue(values, field);
  if (field.kind === "toggle") {
    return (
      <Checkbox
        label={t(field.labelKey)}
        checked={value === true}
        onCheckedChange={(checked) => onChange(withSettingValue(values, field, checked))}
      />
    );
  }
  return (
    <Field label={t(field.labelKey)}>
      <Select
        {...(autoFocus === true ? { "data-autofocus": true } : {})}
        value={String(value)}
        disabled={field.disabledWhen?.(values) === true}
        onChange={(event) => onChange(withSettingValue(values, field, event.target.value))}
      >
        {field.options.map((option) => (
          <option key={option.value} value={option.value}>
            {t(option.textKey)}
          </option>
        ))}
      </Select>
    </Field>
  );
}
