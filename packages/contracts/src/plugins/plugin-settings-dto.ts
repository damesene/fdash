import { z } from "zod";
import { RevisionSchema } from "../settings.ts";
import { FormSchemaSchema } from "./manifest-forms.ts";

/**
 * One value of a plugin form or of plugin settings (brief 8.6 subset): a text, a number, yes or
 * no, or a list of texts. The core checks it against the field's schema.
 */
export const FormValueSchema = z.union([
  z.string().max(65_536),
  z.number(),
  z.boolean(),
  z.array(z.string().max(65_536)).max(1_000),
]);

/** Values by field name. */
export const FormValuesSchema = z.record(z.string().min(1).max(64), FormValueSchema);

/**
 * `GET /plugins/:id/settings` and the answer of a change (API 5.1.0, brief 8.8, ADR-0019): the
 * manifest's settings schema, the stored values of the fields that are not secret (a field without
 * a stored value shows its default) and, for each `secret` field, only whether it is set. Secret
 * values are never sent to the browser.
 */
export const PluginSettingsResponseSchema = z.object({
  revision: RevisionSchema,
  schema: FormSchemaSchema,
  values: FormValuesSchema,
  secrets: z.record(z.string(), z.boolean()),
});

/**
 * `PATCH /plugins/:id/settings` with `If-Match: "<revision>"`: the fields to change; `null`
 * clears a field (back to its default; a secret is no longer set). A secret is changed only by
 * sending a new value. Unknown fields and values the schema does not allow are `VALIDATION_ERROR`
 * with `details.problems` (`{ key, message }`).
 */
export const PluginSettingsPatchSchema = z.object({
  values: z.record(z.string().min(1).max(64), FormValueSchema.nullable()),
});

export type FormValueDto = z.infer<typeof FormValueSchema>;
export type FormValuesDto = z.infer<typeof FormValuesSchema>;
export type PluginSettingsResponseDto = z.infer<typeof PluginSettingsResponseSchema>;
export type PluginSettingsPatchDto = z.infer<typeof PluginSettingsPatchSchema>;
