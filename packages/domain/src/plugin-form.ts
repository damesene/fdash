import { type DomainError, domainError } from "./errors.ts";
import { err, ok, type Result } from "./result.ts";

/**
 * Plugin forms and settings (brief 8.6, 8.8): an object of string, number, integer, boolean and
 * array-of-strings fields, the JSON Schema subset the manifest schema in `@fdash-app/contracts`
 * accepts. The core checks every answer and every settings change against it before plugin code
 * sees the values, so a plugin never gets a value its schema does not allow.
 */

interface FieldCommon {
  readonly title?: string | undefined;
  readonly description?: string | undefined;
}

export type FormFieldSchema =
  | (FieldCommon & {
      readonly type: "string";
      readonly default?: string | undefined;
      readonly enum?: readonly string[] | undefined;
      readonly minLength?: number | undefined;
      readonly maxLength?: number | undefined;
      /** Settings only: stored, never sent back to the browser (brief 8.8). */
      readonly secret?: boolean | undefined;
    })
  | (FieldCommon & {
      readonly type: "number" | "integer";
      readonly default?: number | undefined;
      readonly minimum?: number | undefined;
      readonly maximum?: number | undefined;
    })
  | (FieldCommon & { readonly type: "boolean"; readonly default?: boolean | undefined })
  | (FieldCommon & {
      readonly type: "array";
      readonly items: { readonly type: "string"; readonly enum?: readonly string[] | undefined };
      readonly default?: readonly string[] | undefined;
    });

export interface FormSchema {
  readonly type: "object";
  readonly title?: string | undefined;
  readonly properties: Readonly<Record<string, FormFieldSchema>>;
  readonly required?: readonly string[] | undefined;
}

export type FormValue = string | number | boolean | readonly string[];
export type FormValues = Readonly<Record<string, FormValue>>;

/** Why one field's value was refused; `key` names the field. */
export interface FormProblem {
  readonly key: string;
  readonly message: string;
}

/** Longest text and longest list a field takes, whatever the schema allows. */
const MAX_TEXT_LENGTH = 65_536;
const MAX_LIST_ITEMS = 1_000;

/**
 * Checks values against a form schema. `partial`: only the given fields are checked (a settings
 * change, initial values of a form); otherwise every required field must be given and a required
 * text must not be empty. Unknown fields are refused. Answers the values as typed form values, or
 * `VALIDATION_ERROR` with `details.problems` (one per refused field).
 */
export function checkFormValues(
  schema: FormSchema,
  input: unknown,
  options: { readonly partial?: boolean } = {},
): Result<FormValues, DomainError> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return err(domainError("VALIDATION_ERROR", "Form values must be an object", { problems: [] }));
  }
  const problems: FormProblem[] = [];
  const values: Record<string, FormValue> = {};
  for (const [key, value] of Object.entries(input)) {
    const field = Object.hasOwn(schema.properties, key) ? schema.properties[key] : undefined;
    if (field === undefined) {
      problems.push({ key, message: "Unknown field" });
      continue;
    }
    const checked = checkField(field, value);
    if (typeof checked === "string") problems.push({ key, message: checked });
    else values[key] = checked.value;
  }
  if (options.partial !== true) {
    for (const key of schema.required ?? []) {
      const value = values[key];
      const refused = problems.some((problem) => problem.key === key);
      if (!refused && (value === undefined || value === "")) problems.push({ key, message: "Required" });
    }
  }
  return problems.length === 0
    ? ok(values)
    : err(domainError("VALIDATION_ERROR", "Some values are not valid", { problems }));
}

/** The defaults the schema declares, by field. */
export function formDefaults(schema: FormSchema): FormValues {
  const values: Record<string, FormValue> = {};
  for (const [key, field] of Object.entries(schema.properties)) {
    if (field.default !== undefined) values[key] = field.default;
  }
  return values;
}

/** The fields marked `secret`: write-only from the browser's point of view (brief 8.8). */
export function secretFields(schema: FormSchema): readonly string[] {
  return Object.entries(schema.properties)
    .filter(([, field]) => field.type === "string" && field.secret === true)
    .map(([key]) => key);
}

function checkField(field: FormFieldSchema, value: unknown): { readonly value: FormValue } | string {
  switch (field.type) {
    case "string":
      return checkText(field, value);
    case "number":
    case "integer": {
      if (typeof value !== "number" || !Number.isFinite(value)) return "A number is expected";
      if (field.type === "integer" && !Number.isInteger(value)) return "A whole number is expected";
      if (field.minimum !== undefined && value < field.minimum) return `At least ${field.minimum}`;
      if (field.maximum !== undefined && value > field.maximum) return `At most ${field.maximum}`;
      return { value };
    }
    case "boolean":
      return typeof value === "boolean" ? { value } : "Yes or no is expected";
    case "array": {
      if (!Array.isArray(value) || value.length > MAX_LIST_ITEMS) return "A list of texts is expected";
      const items: string[] = [];
      for (const item of value) {
        if (typeof item !== "string" || item.length > MAX_TEXT_LENGTH) return "A list of texts is expected";
        if (field.items.enum !== undefined && !field.items.enum.includes(item))
          return `Not a choice: ${item}`;
        items.push(item);
      }
      return { value: items };
    }
  }
}

function checkText(
  field: Extract<FormFieldSchema, { readonly type: "string" }>,
  value: unknown,
): { readonly value: string } | string {
  if (typeof value !== "string" || value.length > MAX_TEXT_LENGTH) return "A text is expected";
  if (field.enum !== undefined && !field.enum.includes(value)) return "Not one of the choices";
  if (field.minLength !== undefined && value.length < field.minLength) {
    return `At least ${characters(field.minLength)}`;
  }
  if (field.maxLength !== undefined && value.length > field.maxLength) {
    return `At most ${characters(field.maxLength)}`;
  }
  return { value };
}

function characters(count: number): string {
  return count === 1 ? "1 character" : `${count} characters`;
}
