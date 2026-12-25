import type { FormValuesDto, PluginSettingsResponseDto } from "@fdash-app/contracts";

/**
 * A plugin's settings as its pages get them (`settings.get`, `context.changed`): the core answers only what
 * was saved, so a field never saved gets its default here, as on the settings page. Secrets are left out.
 */
export function pageSettings({
  schema,
  values,
}: Pick<PluginSettingsResponseDto, "schema" | "values">): FormValuesDto {
  const defaults: FormValuesDto = {};
  for (const [id, field] of Object.entries(schema.properties)) {
    const isSecret = field.type === "string" && field.secret === true;
    if (field.default !== undefined && !isSecret) defaults[id] = field.default;
  }
  return { ...defaults, ...values };
}
