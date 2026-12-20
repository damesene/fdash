import { readdir } from "node:fs/promises";
import { join } from "node:path";
import {
  DEFAULT_USER_SETTINGS,
  type Revisioned,
  type UserSettings,
  type UserSettingsPatch,
  type UserSettingsRepository,
} from "@fdash/application";
import { VfsPathSchema } from "@fdash/contracts";
import { type DomainError, domainError, err, ok, type Result, type UserId } from "@fdash/domain";
import { z } from "zod";
import { fromPathDto, toPathDto } from "../wire/path-dto.ts";
import { readJsonFile, writeJsonFileAtomic } from "./atomic-json-file.ts";
import { defineVersionedFormat } from "./versioned-format.ts";

/**
 * The stored shape of `users/<userId>/settings.json` (ADR-0018, ADR-0019). It belongs to this
 * adapter, not to the HTTP contract, so either can change without the other.
 */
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
  }),
});

/** User ids become folder names: letters, digits, `-` and `_` only (v1 knows only `owner`). */
const SAFE_USER_ID = /^[A-Za-z0-9_-]{1,64}$/;

const USER_SETTINGS_FORMAT = defineVersionedFormat({
  name: "user-settings",
  schema: StoredSettingsSchema,
  currentVersion: 1,
  migrations: {},
});

/**
 * Personal settings as one JSON file per user under the configuration folder, written atomically.
 * Updates of one user run one after another, so the revision check and the write cannot interleave.
 */
export class JsonUserSettingsRepository implements UserSettingsRepository {
  readonly #folder: string;
  readonly #queues = new Map<UserId, Promise<unknown>>();
  #writes = 0;

  /** @param folder The folder holding `users/<userId>/settings.json` (the configuration folder). */
  constructor(folder: string) {
    this.#folder = folder;
  }

  async get(userId: UserId): Promise<Result<Revisioned<UserSettings>, DomainError>> {
    return this.#read(userId);
  }

  update(
    userId: UserId,
    patch: UserSettingsPatch,
    baseRevision: number,
  ): Promise<Result<Revisioned<UserSettings>, DomainError>> {
    const run = async (): Promise<Result<Revisioned<UserSettings>, DomainError>> => {
      const current = await this.#read(userId);
      if (!current.ok) return current;
      if (current.value.revision !== baseRevision) {
        return err(
          domainError("CONFLICT", "The settings were changed elsewhere; reload and try again", {
            currentRevision: current.value.revision,
          }),
        );
      }
      const next = { value: { ...current.value.value, ...patch }, revision: current.value.revision + 1 };
      try {
        this.#writes += 1;
        await writeJsonFileAtomic(
          this.#file(userId),
          USER_SETTINGS_FORMAT.encode(toStored(next)),
          `${process.pid}-${this.#writes}`,
        );
      } catch (error) {
        // Only the error code: the message names OS paths, which never leave the server.
        return err(domainError("IO_ERROR", "The settings could not be saved", { reason: errorCode(error) }));
      }
      return ok(next);
    };
    const previous = this.#queues.get(userId) ?? Promise.resolve();
    const result = previous.then(run, run);
    this.#queues.set(userId, result);
    const forget = () => {
      if (this.#queues.get(userId) === result) this.#queues.delete(userId);
    };
    // Handles both outcomes, so a failed run never becomes an unhandled rejection here.
    result.then(forget, forget);
    return result;
  }

  /**
   * Reads every stored settings file once, at startup: an invalid file stops startup with a
   * message naming the file and the problem (brief 10.2), instead of failing later on first use.
   */
  async verifyAll(): Promise<Result<void, DomainError>> {
    let users: string[];
    try {
      users = await readdir(join(this.#folder, "users"));
    } catch (error) {
      if (errorCode(error) === "ENOENT") return ok(undefined);
      return err(
        domainError("IO_ERROR", "The users folder of the settings is unreadable", {
          file: "users",
          reason: errorCode(error),
        }),
      );
    }
    for (const user of users.sort()) {
      if (!SAFE_USER_ID.test(user)) continue;
      const read = await this.#read(user as UserId);
      if (!read.ok) return read;
    }
    return ok(undefined);
  }

  /** The file of a user; user ids that are not safe as a folder name are refused. */
  #file(userId: UserId): string {
    if (!SAFE_USER_ID.test(userId))
      throw new Error(`User id unusable as a folder name: ${JSON.stringify(userId)}`);
    return join(this.#folder, "users", userId, "settings.json");
  }

  async #read(userId: UserId): Promise<Result<Revisioned<UserSettings>, DomainError>> {
    const file = this.#file(userId);
    const invalid = (message: string) =>
      err(
        domainError("IO_ERROR", "Stored settings are unreadable", {
          file: `users/${userId}/settings.json`,
          reason: message,
        }),
      );
    let read: Awaited<ReturnType<typeof readJsonFile>>;
    try {
      read = await readJsonFile(file);
    } catch (error) {
      return invalid(errorCode(error));
    }
    if (read.status === "missing") return ok({ value: DEFAULT_USER_SETTINGS, revision: 0 });
    if (read.status === "invalid") return invalid(read.message);
    const decoded = USER_SETTINGS_FORMAT.decode(read.value);
    if (!decoded.ok) return invalid(decoded.error.message);
    const { settings, revision } = decoded.value;
    const { homeFolder, ...rest } = settings;
    if (homeFolder === undefined) return ok({ value: { ...DEFAULT_USER_SETTINGS, ...rest }, revision });
    const home = fromPathDto(homeFolder);
    if (!home.ok) return invalid(home.error.message);
    return ok({ value: { ...DEFAULT_USER_SETTINGS, ...rest, homeFolder: home.value }, revision });
  }
}

function toStored(settings: Revisioned<UserSettings>): z.output<typeof StoredSettingsSchema> {
  const { homeFolder, ...rest } = settings.value;
  return {
    revision: settings.revision,
    settings: {
      ...rest,
      keymap: { ...rest.keymap } as Record<string, string[]>,
      ...(homeFolder === undefined ? {} : { homeFolder: toPathDto(homeFolder) }),
    },
  };
}

function errorCode(error: unknown): string {
  const code = error instanceof Error && "code" in error ? error.code : undefined;
  return typeof code === "string" ? code : "unknown";
}
