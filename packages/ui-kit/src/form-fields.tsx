import { useId } from "react";
import { cn } from "./cn.ts";
import { Checkbox, Field, FieldGroup, Input, Select, TextArea } from "./form.tsx";

/** What a field holds while it is edited: a text as typed, yes or no, or a list of texts. */
export type FormFieldInput = string | boolean | readonly string[];

/** One field of a {@link FormFields} form, described by data. */
export interface FormFieldItem {
  readonly id: string;
  /** The field's name, read out and shown. */
  readonly label: string;
  /** Help under the field. */
  readonly description?: string;
  /**
   * `text` and `password` (typed, never shown), `number` (typed as text, with a number keyboard on
   * a phone), `checkbox`, `select` (one of `options`), `checkboxes` (any of `options`), `lines`
   * (texts, one per line).
   */
  readonly kind: "text" | "password" | "number" | "checkbox" | "select" | "checkboxes" | "lines";
  readonly options?: readonly { readonly id: string; readonly label: string }[];
  readonly required?: boolean;
  /** A state read out with the field, under it: "Set" for a stored secret. */
  readonly note?: string;
  /** Why the value cannot be used; marks the field invalid. */
  readonly problem?: string;
}

export interface FormFieldsProps {
  readonly fields: readonly FormFieldItem[];
  readonly values: Readonly<Record<string, FormFieldInput>>;
  readonly onChange: (id: string, value: FormFieldInput) => void;
}

/**
 * A form drawn from data (plugin forms and plugin settings, brief 8.6): one labelled control per
 * field, its help, note and problem under it and named by `aria-describedby`. The owner keeps the
 * values and puts the form in a `Modal`, which is a dialog or a sheet as the input suits.
 */
export function FormFields({ fields, values, onChange }: FormFieldsProps) {
  return (
    <div className="grid gap-3">
      {fields.map((field) => (
        <FormFieldRow key={field.id} field={field} value={values[field.id]} onChange={onChange} />
      ))}
    </div>
  );
}

function FormFieldRow({
  field,
  value,
  onChange,
}: {
  readonly field: FormFieldItem;
  readonly value: FormFieldInput | undefined;
  readonly onChange: FormFieldsProps["onChange"];
}) {
  const id = useId();
  const notes = [
    field.description === undefined
      ? undefined
      : { id: `${id}-help`, text: field.description, problem: false },
    field.note === undefined ? undefined : { id: `${id}-note`, text: field.note, problem: false },
    field.problem === undefined ? undefined : { id: `${id}-problem`, text: field.problem, problem: true },
  ].filter((note) => note !== undefined);
  const described = notes.length === 0 ? undefined : notes.map((note) => note.id).join(" ");
  const control = {
    "aria-describedby": described,
    "aria-invalid": field.problem === undefined ? undefined : true,
    "aria-required": field.required === true ? true : undefined,
  } as const;
  const text = typeof value === "string" ? value : "";
  const list = Array.isArray(value) ? (value as readonly string[]) : [];
  return (
    <div className="grid min-w-0 gap-1">
      {field.kind === "checkbox" ? (
        <Checkbox
          label={field.label}
          checked={value === true}
          onCheckedChange={(on) => onChange(field.id, on)}
        />
      ) : field.kind === "checkboxes" ? (
        <FieldGroup label={field.label}>
          {(field.options ?? []).map((option) => (
            <Checkbox
              key={option.id}
              label={option.label}
              checked={list.includes(option.id)}
              onCheckedChange={(on) =>
                onChange(field.id, on ? [...list, option.id] : list.filter((chosen) => chosen !== option.id))
              }
            />
          ))}
        </FieldGroup>
      ) : (
        <Field label={field.label}>
          {field.kind === "select" ? (
            <Select {...control} value={text} onChange={(event) => onChange(field.id, event.target.value)}>
              {text === "" || field.required !== true ? <option value="" /> : null}
              {(field.options ?? []).map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </Select>
          ) : field.kind === "lines" ? (
            <TextArea
              {...control}
              value={list.join("\n")}
              onChange={(event) =>
                onChange(
                  field.id,
                  event.target.value
                    .split("\n")
                    .filter((line, index, lines) => line !== "" || index === lines.length - 1),
                )
              }
            />
          ) : (
            <Input
              {...control}
              type={field.kind === "password" ? "password" : "text"}
              inputMode={field.kind === "number" ? "decimal" : undefined}
              autoComplete={field.kind === "password" ? "new-password" : "off"}
              value={text}
              onChange={(event) => onChange(field.id, event.target.value)}
            />
          )}
        </Field>
      )}
      {notes.map((note) => (
        <p
          key={note.id}
          id={note.id}
          className={cn("m-0 text-meta", note.problem ? "text-danger" : "text-muted-fg")}
        >
          {note.text}
        </p>
      ))}
    </div>
  );
}
