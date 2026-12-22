import {
  applySettingsPatch,
  DEFAULT_USER_SETTINGS,
  type Revisioned,
  type UserSettings,
  type UserSettingsPatch,
  type UserSettingsRepository,
} from "@fdash-app/application";
import { VfsPathSchema } from "@fdash-app/contracts";
import { fromPathDto, toPathDto } from "@fdash-app/core-api/wire";
import { type DomainError, err, ok, type Result, type UserId } from "@fdash-app/domain";
import { z } from "zod";
import { PerUserJsonFile, revisionConflict } from "./per-user-json-file.ts";
import { defineVersionedFormat } from "./versioned-format.ts";

/**
 * The stored shape of `users/<userId>/settings.json` (ADR-0018, ADR-0019). It belongs to this
 * adapter, not to the HTTP contract, so either can change without the other: the action bar lists
 * are plain lists of ids here, without the request limits of `ActionBarOrderSchema`, so tightening
 * the contract never makes a stored file unreadable. (`VfsPathSchema` is the structured path form
 * ADR-0004 fixes for the wire and storage alike.)
 */
const StoredActionBarSchema = z.object({ browsing: z.array(z.string()), selection: z.array(z.string()) });

const StoredSettingsSchema = z.object({
  revision: z.int().positive(),
  settings: z.object({
    theme: z.enum(["system", "light", "dark"]),
    dateFormat: z.enum(["locale", "iso"]),
    sizeFormat: z.enum(["binary", "decimal"]),
    keymap: z.record(z.string(), z.array(z.string())),
    defaultConflictPolicy: z.enum(["ask", "overwrite", "skip", "rename", "overwriteIfNewer"]),
    newTabLocation: z.enum(["home", "current"]),
    defaultViewMode: z.enum(["details", "compact"]),
    defaultSort: z.object({ key: z.enum(["name", "ext", "size", "mtime"]), dir: z.enum(["asc", "desc"]) }),
    showHidden: z.boolean(),
    homeFolder: VfsPathSchema.optional(),
    actionBar: StoredActionBarSchema,
    defaultViewers: z.record(z.string(), z.string()),
  }),
});

const USER_SETTINGS_FORMAT = defineVersionedFormat({
  name: "user-settings",
  schema: StoredSettingsSchema,
  currentVersion: 3,
  migrations: {
    // Version 2 adds the phone's action bar order; version 1 files keep the default order.
    1: (document) => {
      const settings = (document.settings ?? {}) as Record<string, unknown>;
      return { ...document, settings: { ...settings, actionBar: { browsing: [], selection: [] } } };
    },
    // Version 3 adds the viewers chosen per extension (M5 L5); none chosen yet.
    2: (document) => {
      const settings = (document.settings ?? {}) as Record<string, unknown>;
      return { ...document, settings: { ...settings, defaultViewers: {} } };
    },
  },
});

/**
 * Personal settings as one JSON file per user under the configuration folder
 * (`users/<userId>/settings.json`), written atomically; updates of one user run one after another.
 */
export class JsonUserSettingsRepository implements UserSettingsRepository {
  readonly #file: PerUserJsonFile<Revisioned<UserSettings>, z.output<typeof StoredSettingsSchema>>;

  /** @param folder The folder holding `users/<userId>/settings.json` (the configuration folder). */
  constructor(folder: string) {
    this.#file = new PerUserJsonFile({
      folder,
      fileName: "settings.json",
      what: "settings",
      format: USER_SETTINGS_FORMAT,
      empty: { value: DEFAULT_USER_SETTINGS, revision: 0 },
      fromStored,
      toStored,
    });
  }

  get(userId: UserId): Promise<Result<Revisioned<UserSettings>, DomainError>> {
    return this.#file.read(userId);
  }

  update(
    userId: UserId,
    patch: UserSettingsPatch,
    baseRevision: number,
  ): Promise<Result<Revisioned<UserSettings>, DomainError>> {
    return this.#file.update(userId, (current) =>
      current.revision === baseRevision
        ? ok({ value: applySettingsPatch(current.value, patch), revision: current.revision + 1 })
        : err(revisionConflict("settings", current.revision)),
    );
  }

  /** Checks every stored settings file at startup (brief 10.2); see `PerUserJsonFile.verifyAll`. */
  verifyAll(): Promise<Result<void, DomainError>> {
    return this.#file.verifyAll();
  }
}

function fromStored(stored: z.output<typeof StoredSettingsSchema>): Result<Revisioned<UserSettings>, string> {
  const { homeFolder, ...rest } = stored.settings;
  const { revision } = stored;
  if (homeFolder === undefined) return ok({ value: { ...DEFAULT_USER_SETTINGS, ...rest }, revision });
  const home = fromPathDto(homeFolder);
  if (!home.ok) return err(home.error.message);
  return ok({ value: { ...DEFAULT_USER_SETTINGS, ...rest, homeFolder: home.value }, revision });
}

function toStored(settings: Revisioned<UserSettings>): z.output<typeof StoredSettingsSchema> {
  const { homeFolder, ...rest } = settings.value;
  return {
    revision: settings.revision,
    settings: {
      ...rest,
      keymap: { ...rest.keymap } as Record<string, string[]>,
      actionBar: { browsing: [...rest.actionBar.browsing], selection: [...rest.actionBar.selection] },
      defaultViewers: { ...rest.defaultViewers },
      ...(homeFolder === undefined ? {} : { homeFolder: toPathDto(homeFolder) }),
    },
  };
}
