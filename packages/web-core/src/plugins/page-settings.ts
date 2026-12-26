import type { FormValuesDto, PluginSettingsResponseDto } from "@fdash-app/contracts";
import type { DeviceKind } from "../settings/device-kind.ts";
import { effectivePluginValues } from "../settings/settings-sets.ts";

/**
 * A plugin's settings as its pages get them on this kind of device (`settings.get`, `settings.set`,
 * `context.changed`): the core answers only what was saved, so a field never saved gets its default here, as on the
 * settings page. Secrets are left out.
 */
export function pageSettings(
  stored: Pick<PluginSettingsResponseDto, "schema" | "values" | "sets">,
  kind: DeviceKind,
): FormValuesDto {
  const defaults: FormValuesDto = {};
  for (const [id, field] of Object.entries(stored.schema.properties)) {
    if (field.default !== undefined && !isSecret(field)) defaults[id] = field.default;
  }
  return { ...defaults, ...effectivePluginValues(stored, kind) };
}

/**
 * Why a page may not save these values (`settings.set`): a field its plugin does not declare or a secret one.
 * Whether each value fits its field is the core's to say.
 */
export function pageSettingsProblem(
  { schema }: Pick<PluginSettingsResponseDto, "schema">,
  values: FormValuesDto,
): string | undefined {
  for (const id of Object.keys(values)) {
    const field = Object.hasOwn(schema.properties, id) ? schema.properties[id] : undefined;
    if (field === undefined) return `The plugin has no setting ${id}`;
    if (isSecret(field)) return `A page cannot change the secret setting ${id}`;
  }
  return undefined;
}

type Field = PluginSettingsResponseDto["schema"]["properties"][string];

function isSecret(field: Field): boolean {
  return field.type === "string" && field.secret === true;
}
