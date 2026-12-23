import type { FormFieldItem } from "@fdash-app/ui-kit";
import {
  type CoreClientError,
  clearedSecretOf,
  type FormFieldModel,
  type FormProblemCode,
} from "@fdash-app/web-core";
import type { TFunction } from "i18next";

const KINDS: Readonly<Record<FormFieldModel["kind"], FormFieldItem["kind"]>> = {
  text: "text",
  secret: "password",
  number: "number",
  integer: "number",
  toggle: "checkbox",
  choice: "select",
  choices: "checkboxes",
  lines: "lines",
};

/**
 * The fields of a plugin form or of plugin settings as the ui-kit `FormFields` draws them, with
 * the app's texts: whether a secret is set, "Remove the stored …" and why a value is refused
 * (`problems`: the app's codes or the core's messages, by field).
 */
export function formItems(
  t: TFunction,
  fields: readonly FormFieldModel[],
  problems: Readonly<Record<string, string>>,
): readonly FormFieldItem[] {
  return fields.map((field) => {
    const cleared = clearedSecretOf(field.id);
    const problem = problems[field.id];
    return {
      id: field.id,
      label: cleared === undefined ? field.label : t("pluginForms.removeSecret", { label: field.label }),
      kind: KINDS[field.kind],
      required: field.required,
      ...(field.description === undefined ? {} : { description: field.description }),
      ...(field.options === undefined
        ? {}
        : {
            options: field.options.map((option, index) => ({
              id: option,
              label: field.optionLabels?.[index] ?? option,
            })),
          }),
      ...(field.secretSet === undefined
        ? {}
        : { note: field.secretSet ? t("pluginForms.secretSet") : t("pluginForms.secretNotSet") }),
      ...(problem === undefined ? {} : { problem }),
    };
  });
}

/** The app's problem codes in words. */
export function problemTexts(
  t: TFunction,
  problems: Readonly<Record<string, FormProblemCode>>,
): Readonly<Record<string, string>> {
  return Object.fromEntries(
    Object.entries(problems).map(([key, code]) => [key, t(`pluginForms.problem.${code}`)]),
  );
}

/** The fields the core refused (`VALIDATION_ERROR` with `details.problems`), by field. */
export function refusedFields(error: CoreClientError): Readonly<Record<string, string>> | undefined {
  if (error.kind !== "api" || error.code !== "VALIDATION_ERROR") return undefined;
  const listed = error.details?.problems;
  if (!Array.isArray(listed)) return undefined;
  const refused: Record<string, string> = {};
  for (const problem of listed as unknown[]) {
    if (typeof problem !== "object" || problem === null) continue;
    const { key, message } = problem as { key?: unknown; message?: unknown };
    if (typeof key === "string" && typeof message === "string") refused[key] = message;
  }
  return refused;
}
