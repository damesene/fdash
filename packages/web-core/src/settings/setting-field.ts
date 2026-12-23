/**
 * Settings the settings dialog edits, as data (m6-change-amplification B1): each field names its
 * key, its label string and, for a choice, its options with their strings. The dialog draws the
 * tables (`USER_SETTING_FIELDS` in `user-setting-fields.ts`, `DEVICE_SETTING_FIELDS` next to
 * `DeviceSettings`), its draft,
 * patch and "changed" test are computed from them, and the device settings decoder reads a stored
 * choice by the same options. A new choice setting is its type, its default and one table line
 * (plus its strings); `settings-fields.test.ts` in tooling/architecture fails when the dialog names
 * a field itself.
 */

/** One value of a choice setting and the string key of its text. */
export interface SettingOption<V extends string = string> {
  readonly value: V;
  readonly textKey: string;
}

/** A setting chosen from a list (a select). */
export interface ChoiceField<S> {
  readonly kind: "choice";
  readonly key: keyof S & string;
  readonly labelKey: string;
  readonly options: readonly SettingOption[];
  /** Shown but not editable while this holds (it does not apply to the other values). */
  readonly disabledWhen?: (values: S) => boolean;
}

/** A setting that is on or off (a checkbox). */
export interface ToggleField<S> {
  readonly kind: "toggle";
  readonly key: keyof S & string;
  readonly labelKey: string;
}

export type SettingField<S> = ChoiceField<S> | ToggleField<S>;

/** Keys of `S` whose values are strings (what a choice field may name). */
type ChoiceKey<S> = { [K in keyof S]: S[K] extends string ? K : never }[keyof S] & string;
/** Keys of `S` whose values are booleans (what a toggle field may name). */
type ToggleKey<S> = { [K in keyof S]: S[K] extends boolean ? K : never }[keyof S] & string;

/**
 * Field builders for one settings type: a choice's option values are checked against the
 * setting's type, a toggle names a boolean setting.
 */
export function fieldsOf<S>() {
  return {
    choice<K extends ChoiceKey<S>>(
      key: K,
      labelKey: string,
      options: readonly SettingOption<S[K] & string>[],
      disabledWhen?: (values: S) => boolean,
    ): ChoiceField<S> {
      return {
        kind: "choice",
        key,
        labelKey,
        options,
        ...(disabledWhen === undefined ? {} : { disabledWhen }),
      };
    },
    toggle(key: ToggleKey<S>, labelKey: string): ToggleField<S> {
      return { kind: "toggle", key, labelKey };
    },
  };
}

/** A field's value in a settings object (a string for a choice, a boolean for a toggle). */
export function settingValue<S>(values: S, field: SettingField<S>): string | boolean {
  return values[field.key] as string | boolean;
}

/** The settings with one field changed; a choice takes only one of its options. */
export function withSettingValue<S>(values: S, field: SettingField<S>, value: string | boolean): S {
  if (field.kind === "choice" && !field.options.some((option) => option.value === value)) return values;
  if (field.kind === "toggle" && typeof value !== "boolean") return values;
  return { ...values, [field.key]: value };
}

/** The fields whose values differ between two settings objects, as a patch of the edited values. */
export function changedSettings<S>(fields: readonly SettingField<S>[], shown: S, edited: S): Partial<S> {
  const changed = fields.filter((field) => settingValue(shown, field) !== settingValue(edited, field));
  return Object.fromEntries(changed.map((field) => [field.key, edited[field.key]])) as Partial<S>;
}
