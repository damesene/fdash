import type { z } from "zod";

/** What a setting of a module can be: a switch, a choice or a number. */
export type ModuleSettingValue = boolean | string | number;

/** One setting of a feature module (ADR-0053): what it may be and what it is until the user changes it. */
export interface ModuleSettingDefinition<V extends ModuleSettingValue = ModuleSettingValue> {
  readonly schema: z.ZodType<V>;
  readonly default: V;
}

/**
 * Declares the settings of a feature module by their names. The declaration goes into the one registry
 * (`modules/registry.ts`); on the wire a setting is `modules["<module>.<name>"]` of the user's settings, and the
 * core refuses a name that is not declared. What is stored for a module that is gone stays, unread.
 */
export function defineModuleSettings<D extends Readonly<Record<string, ModuleSettingDefinition>>>(
  definitions: D,
): D {
  for (const [name, { schema, default: value }] of Object.entries(definitions)) {
    if (!/^[A-Za-z][A-Za-z0-9]{0,63}$/.test(name)) throw new Error(`Unusable name of a setting: ${name}`);
    if (!schema.safeParse(value).success) throw new Error(`The default of ${name} is not one of its values`);
  }
  return definitions;
}
