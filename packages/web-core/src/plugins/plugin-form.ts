import type { FormSchema, FormValueDto, FormValuesDto } from "@fdash-app/contracts";

/**
 * Plugin forms and plugin settings in the browser (brief 8.6, 8.8): the fields a form schema
 * describes, what the user typed (a draft: texts as typed, so a half-typed number survives), and
 * the answer sent to the core, which checks it again. Pure; the app draws the fields with the
 * ui-kit `FormFields` and translates the problem codes.
 */

/** How a field is edited. */
export type FormFieldKind =
  | "text"
  /** A secret setting: typed, never shown; empty keeps what is stored. */
  | "secret"
  | "number"
  | "integer"
  | "toggle"
  /** One of fixed texts. */
  | "choice"
  /** Any of fixed texts. */
  | "choices"
  /** Texts, one per line. */
  | "lines";

export interface FormFieldModel {
  /** The field's name in the schema, or `<name>:clear` for "remove the stored secret". */
  readonly id: string;
  /** The schema's `title`, else the field name. */
  readonly label: string;
  readonly description?: string;
  readonly kind: FormFieldKind;
  readonly options?: readonly string[];
  /** The text shown for each option, in the same order (the schema's `enumTitles`). */
  readonly optionLabels?: readonly string[];
  readonly required: boolean;
  /** A secret setting that is stored now (only whether, never its value). */
  readonly secretSet?: boolean;
}

/** What the user typed, by field id. */
export type FormDraft = Readonly<Record<string, string | boolean | readonly string[]>>;

/** Why the app refuses to send a field yet: the core gives the same answer, later. */
export type FormProblemCode = "required" | "number" | "integer";

/** Values to send (`null` clears a setting) and the fields that cannot be sent yet. */
export interface FormAnswer {
  readonly values: Readonly<Record<string, FormValueDto | null>>;
  readonly problems: Readonly<Record<string, FormProblemCode>>;
}

/** Suffix of the field that removes a stored secret. */
const CLEAR = ":clear";

/**
 * The fields of a schema in declaration order. With `secrets` (plugin settings), a `secret` text
 * is a secret field, and one that is stored also gets a "remove" toggle right after it.
 */
export function formFields(
  schema: FormSchema,
  secrets?: Readonly<Record<string, boolean>>,
): readonly FormFieldModel[] {
  const fields: FormFieldModel[] = [];
  const required = new Set(schema.required ?? []);
  for (const [id, field] of Object.entries(schema.properties)) {
    const base = {
      id,
      label: field.title ?? id,
      ...(field.description === undefined ? {} : { description: field.description }),
      required: required.has(id),
    };
    switch (field.type) {
      case "string":
        if (field.secret === true && secrets !== undefined) {
          const set = secrets[id] === true;
          fields.push({ ...base, kind: "secret", secretSet: set });
          if (set) fields.push({ id: `${id}${CLEAR}`, label: base.label, kind: "toggle", required: false });
        } else if (field.enum !== undefined) {
          const labels = field.enumTitles === undefined ? {} : { optionLabels: field.enumTitles };
          fields.push({ ...base, kind: "choice", options: field.enum, ...labels });
        } else fields.push({ ...base, kind: "text" });
        break;
      case "number":
      case "integer":
        fields.push({ ...base, kind: field.type });
        break;
      case "boolean":
        fields.push({ ...base, kind: "toggle" });
        break;
      case "array":
        fields.push(
          field.items.enum === undefined
            ? { ...base, kind: "lines" }
            : { ...base, kind: "choices", options: field.items.enum },
        );
        break;
    }
  }
  return fields;
}

/** Whether a field id is the "remove the stored secret" toggle, and of which field. */
export function clearedSecretOf(fieldId: string): string | undefined {
  return fieldId.endsWith(CLEAR) ? fieldId.slice(0, -CLEAR.length) : undefined;
}

/** The draft a form starts with: `values`, else the schema's defaults, else empty. */
export function formDraft(schema: FormSchema, values: FormValuesDto = {}): FormDraft {
  const draft: Record<string, string | boolean | readonly string[]> = {};
  for (const [id, field] of Object.entries(schema.properties)) {
    const value = Object.hasOwn(values, id) ? values[id] : field.default;
    switch (field.type) {
      case "string":
        draft[id] = typeof value === "string" && field.secret !== true ? value : "";
        break;
      case "number":
      case "integer":
        draft[id] = typeof value === "number" ? String(value) : "";
        break;
      case "boolean":
        draft[id] = value === true;
        break;
      case "array":
        draft[id] = Array.isArray(value) ? value : [];
        break;
    }
  }
  return draft;
}

/**
 * The values to send for a draft. A form (`mode: "form"`) sends every field that has a value; a
 * settings change (`mode: "settings"`) sends only what differs from `initial`, `null` for a field
 * emptied (back to its default) or a secret to remove, and a typed secret (an empty one keeps the
 * stored secret). Problems are what the app can tell before sending: a required field left empty,
 * a number that is not one.
 */
export function formAnswer(
  schema: FormSchema,
  draft: FormDraft,
  mode: "form" | "settings",
  initial: FormDraft = {},
): FormAnswer {
  const values: Record<string, FormValueDto | null> = {};
  const problems: Record<string, FormProblemCode> = {};
  const required = new Set(schema.required ?? []);
  for (const [id, field] of Object.entries(schema.properties)) {
    const raw = draft[id];
    if (mode === "settings" && field.type === "string" && field.secret === true) {
      if (draft[`${id}${CLEAR}`] === true) values[id] = null;
      else if (typeof raw === "string" && raw !== "") values[id] = raw;
      continue;
    }
    const value = draftValue(field.type, raw);
    const changed = mode === "form" || !sameDraft(raw, initial[id]);
    if (typeof value === "object" && !Array.isArray(value)) {
      problems[id] = value.problem;
    } else if (value === undefined || value === "") {
      if (required.has(id)) problems[id] = "required";
      else if (mode === "settings" && changed) values[id] = null;
    } else if (changed) {
      values[id] = value;
    }
  }
  return { values, problems };
}

function draftValue(
  type: FormSchema["properties"][string]["type"],
  raw: FormDraft[string] | undefined,
): FormValueDto | undefined | { readonly problem: FormProblemCode } {
  switch (type) {
    case "string":
      return typeof raw === "string" ? raw : undefined;
    case "number":
    case "integer": {
      const text = typeof raw === "string" ? raw.trim() : "";
      if (text === "") return undefined;
      const number = Number(text);
      if (!Number.isFinite(number)) return { problem: "number" };
      if (type === "integer" && !Number.isInteger(number)) return { problem: "integer" };
      return number;
    }
    case "boolean":
      return raw === true;
    case "array":
      return typeof raw === "object" ? raw.filter((item) => item !== "") : [];
  }
}

function sameDraft(a: FormDraft[string] | undefined, b: FormDraft[string] | undefined): boolean {
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((item, i) => item === b[i]);
  return a === b;
}
