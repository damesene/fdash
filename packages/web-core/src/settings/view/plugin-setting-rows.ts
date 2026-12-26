import type { FormValueDto, PluginSettingsResponseDto } from "@fdash-app/contracts";
import {
  clearedSecretOf,
  type FormFieldModel,
  type FormProblemCode,
  formAnswer,
  formDraft,
  formFields,
} from "../../plugins/plugin-form.ts";
import { pluginValuesIn, type SettingsTarget } from "../settings-sets.ts";
import type { SettingControl, SettingRowModel } from "./setting-row.ts";
import { type SettingStanding, standingIn } from "./setting-standing.ts";

/** A setting of a plugin, drawn like the app's own. */
export interface PluginSettingRow extends SettingRowModel {
  /** The field in the plugin's settings. */
  readonly field: string;
  readonly standing: SettingStanding;
}

/** A secret of a plugin (an API key): only whether it is stored is known, never what it is. */
export interface PluginKeyRow {
  readonly id: string;
  readonly field: string;
  readonly label: string;
  readonly description?: string;
  readonly stored: boolean;
}

export interface PluginRows {
  readonly keys: readonly PluginKeyRow[];
  readonly settings: readonly PluginSettingRow[];
}

function controlOf(field: FormFieldModel): SettingControl {
  const options = (field.options ?? []).map((value, index) => ({
    value,
    text: { words: field.optionLabels?.[index] ?? value },
  }));
  switch (field.kind) {
    case "choice":
    case "choices":
      return { kind: field.kind, options };
    case "integer":
    case "number":
      return { kind: "number" };
    case "toggle":
    case "lines":
      return { kind: field.kind };
    case "text":
    case "secret":
      return { kind: "text" };
  }
}

/** The keys and settings of a plugin from what the core answers (`GET /plugins/:id/settings`), as they are in `target`. */
export function pluginRows(
  pluginId: string,
  stored: PluginSettingsResponseDto,
  target: SettingsTarget,
): PluginRows {
  const everywhere = formDraft(stored.schema, stored.values);
  const initial = formDraft(stored.schema);
  const { phone } = stored.sets;
  const onPhone = formDraft(stored.schema, pluginValuesIn(stored, "phone"));
  const fields = formFields(stored.schema, stored.secrets).filter(
    (field) => clearedSecretOf(field.id) === undefined,
  );
  const id = (field: string) => `plugin.${pluginId}.${field}`;
  return {
    keys: fields
      .filter((field) => field.kind === "secret")
      .map(({ id: field, label, description, secretSet }) => ({
        ...{ id: id(field), field, label, stored: secretSet === true },
        ...(description === undefined ? {} : { description }),
      })),
    settings: fields
      .filter((field) => field.kind !== "secret")
      .map((field) => ({
        ...{ id: id(field.id), field: field.id, label: { words: field.label }, control: controlOf(field) },
        ...(field.description === undefined ? {} : { description: { words: field.description } }),
        standing: standingIn(target, {
          everywhere: everywhere[field.id] ?? null,
          initial: initial[field.id] ?? null,
          own: Object.hasOwn(phone, field.id) ? { value: onPhone[field.id] ?? null } : undefined,
        }),
      })),
  };
}

/** What to send for one field of a plugin, or why its value cannot be sent. */
export type PluginSettingChange =
  | { readonly ok: true; readonly values: Readonly<Record<string, FormValueDto | null>> }
  | { readonly ok: false; readonly problem: FormProblemCode };

/** The change of one field in `target`; an emptied one is put back. Without a difference nothing is sent. */
export function pluginSettingChange(
  stored: PluginSettingsResponseDto,
  target: SettingsTarget,
  field: string,
  value: string | boolean | readonly string[],
): PluginSettingChange {
  const before = formDraft(stored.schema, pluginValuesIn(stored, target));
  const answer = formAnswer(stored.schema, { ...before, [field]: value }, "settings", before);
  const problem = answer.problems[field];
  if (problem !== undefined) return { ok: false, problem };
  // Only the field: another required one that has no value yet has a row of its own.
  const changed = Object.entries(answer.values).filter(([name]) => name === field);
  return { ok: true, values: Object.fromEntries(changed) };
}
