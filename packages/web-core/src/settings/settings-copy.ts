import {
  USER_SETTINGS_DEFAULTS,
  type UserSettingsDto,
  UserSettingsSchema,
  type UserSettingsSetDto,
} from "@fdash-app/contracts";
import type { StoredUserSettings } from "./settings-sets.ts";

/** Version of the copy's form; a copy of another version is not read. */
const SETTINGS_COPY_VERSION = 1;

/** The settings as this device keeps them for its next start (plain JSON). */
export interface SettingsCopy extends StoredUserSettings {
  readonly schemaVersion: typeof SETTINGS_COPY_VERSION;
}

export function encodeSettingsCopy(stored: StoredUserSettings): SettingsCopy {
  return { schemaVersion: SETTINGS_COPY_VERSION, ...stored };
}

/**
 * Reads a copy back. It only bridges the time until the core answers, so reading never fails: a value this fdash
 * does not know is left out field by field, and `undefined` is no usable copy at all.
 */
export function decodeSettingsCopy(copy: unknown): StoredUserSettings | undefined {
  if (!isRecord(copy) || copy.schemaVersion !== SETTINGS_COPY_VERSION) return undefined;
  const { revision, settings, sets } = copy;
  if (typeof revision !== "number" || !isRecord(settings) || !isRecord(sets)) return undefined;
  const known = knownValues(settings);
  const everywhere = { ...USER_SETTINGS_DEFAULTS, ...known } as UserSettingsDto;
  return {
    revision,
    settings: {
      ...everywhere,
      modules: { ...USER_SETTINGS_DEFAULTS.modules, ...everywhere.modules },
    },
    sets: { phone: (isRecord(sets.phone) ? knownValues(sets.phone) : {}) as UserSettingsSetDto },
  };
}

function knownValues(values: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(UserSettingsSchema.shape).flatMap(([key, schema]) => {
      if (values[key] === undefined) return [];
      const parsed = schema.safeParse(values[key]);
      return parsed.success ? [[key, parsed.data]] : [];
    }),
  );
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
