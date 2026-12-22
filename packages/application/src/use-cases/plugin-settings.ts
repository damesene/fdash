import {
  checkFormValues,
  type DomainError,
  domainError,
  err,
  type FormSchema,
  type FormValue,
  type FormValues,
  formDefaults,
  ok,
  type Result,
  secretFields,
  type UserIdentity,
} from "@fdash-app/domain";
import type { PluginView } from "../plugins.ts";
import type { AccessPolicy } from "../ports/access-policy.ts";
import type { PluginSettingsRepository, PluginSettingsValues } from "../ports/plugin-settings-repository.ts";

/**
 * A plugin's settings as the browser may see them (brief 8.8): the schema, the stored values of
 * the fields that are not secret (defaults are the client's to show), and for each secret field
 * only whether it is set. Secret values never leave the server this way.
 */
export interface PluginSettingsView {
  readonly pluginId: string;
  readonly revision: number;
  readonly schema: FormSchema;
  readonly values: FormValues;
  readonly secrets: Readonly<Record<string, boolean>>;
}

/**
 * A change from the browser: fields to set, and fields to clear (`null` on the wire): a cleared
 * field takes its default again, a cleared secret is no longer set.
 */
export interface PluginSettingsPatch {
  readonly set: Readonly<Record<string, unknown>>;
  readonly clear: readonly string[];
}

export interface PluginSettingsDeps {
  readonly access: AccessPolicy;
  readonly plugins: { get(id: string): Promise<Result<PluginView, DomainError>> };
  /** Absent: this fdash cannot store plugin settings (`UNSUPPORTED`). */
  readonly pluginSettings?: PluginSettingsRepository;
}

/** `GET /plugins/:id/settings` (brief 9): the owner reads a plugin's settings, secrets masked. */
export class GetPluginSettings {
  readonly #deps: PluginSettingsDeps;

  constructor(deps: PluginSettingsDeps) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity, pluginId: string): Promise<Result<PluginSettingsView, DomainError>> {
    const target = await settingsTarget(this.#deps, identity, pluginId);
    if (!target.ok) return target;
    const stored = await target.value.repository.get(pluginId);
    if (!stored.ok) return stored;
    return ok(view(pluginId, target.value.schema, stored.value.value, stored.value.revision));
  }
}

/**
 * `PATCH /plugins/:id/settings` (brief 9): checks the change against the manifest's settings
 * schema (unknown fields, types, ranges, choices; required fields after the change), then stores
 * it based on the revision the client saw (ADR-0019). The plugin reads the new values on its next
 * call (`settings.get`). Answers the settings as `GET` does, secrets masked.
 */
export class UpdatePluginSettings {
  readonly #deps: PluginSettingsDeps;

  constructor(deps: PluginSettingsDeps) {
    this.#deps = deps;
  }

  async execute(
    identity: UserIdentity,
    pluginId: string,
    patch: PluginSettingsPatch,
    baseRevision: number,
  ): Promise<Result<PluginSettingsView, DomainError>> {
    const target = await settingsTarget(this.#deps, identity, pluginId);
    if (!target.ok) return target;
    const { schema, repository } = target.value;
    const unknown = patch.clear.filter((key) => !Object.hasOwn(schema.properties, key));
    if (unknown.length > 0) {
      return err(
        domainError("VALIDATION_ERROR", "Some values are not valid", {
          problems: unknown.map((key) => ({ key, message: "Unknown field" })),
        }),
      );
    }
    const values = checkFormValues(schema, patch.set, { partial: true });
    if (!values.ok) return values;
    const current = await repository.get(pluginId);
    if (!current.ok) return current;
    const after: Record<string, unknown> = {
      ...formDefaults(schema),
      ...current.value.value,
      ...values.value,
    };
    for (const key of patch.clear) {
      const fallback = schema.properties[key]?.default;
      if (fallback === undefined) delete after[key];
      else after[key] = fallback;
    }
    const complete = checkFormValues(schema, known(schema, after));
    if (!complete.ok) return complete;
    const updated = await repository.update(
      pluginId,
      { set: values.value, remove: patch.clear },
      baseRevision,
    );
    if (!updated.ok) return updated;
    return ok(view(pluginId, schema, updated.value.value, updated.value.revision));
  }
}

async function settingsTarget(
  deps: PluginSettingsDeps,
  identity: UserIdentity,
  pluginId: string,
): Promise<
  Result<{ readonly schema: FormSchema; readonly repository: PluginSettingsRepository }, DomainError>
> {
  const allowed = await deps.access.check(identity, "manage", { kind: "plugin", pluginId });
  if (!allowed.ok) return allowed;
  const plugin = await deps.plugins.get(pluginId);
  if (!plugin.ok) return plugin;
  const schema = plugin.value.settings;
  if (schema === undefined) {
    return err(domainError("NOT_FOUND", `Plugin '${pluginId}' has no settings`, { pluginId }));
  }
  if (deps.pluginSettings === undefined) {
    return err(domainError("UNSUPPORTED", "This fdash cannot store plugin settings", { pluginId }));
  }
  return ok({ schema, repository: deps.pluginSettings });
}

function view(
  pluginId: string,
  schema: FormSchema,
  stored: PluginSettingsValues,
  revision: number,
): PluginSettingsView {
  const secrets = secretFields(schema);
  const values: Record<string, FormValue> = {};
  for (const [key, value] of Object.entries(known(schema, stored))) {
    if (secrets.includes(key)) continue;
    // A value stored before the schema changed may no longer fit it: it is left out.
    const checked = checkFormValues(schema, { [key]: value }, { partial: true });
    const fits = checked.ok ? checked.value[key] : undefined;
    if (fits !== undefined) values[key] = fits;
  }
  return {
    pluginId,
    revision,
    schema,
    values,
    secrets: Object.fromEntries(
      secrets.map((key) => [key, typeof stored[key] === "string" && stored[key] !== ""]),
    ),
  };
}

/** The values of fields the schema still declares (a newer plugin version may have dropped some). */
function known(schema: FormSchema, values: PluginSettingsValues): Record<string, unknown> {
  return Object.fromEntries(Object.entries(values).filter(([key]) => Object.hasOwn(schema.properties, key)));
}
