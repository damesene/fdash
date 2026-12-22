import { join } from "node:path";
import type {
  PluginSettingsChange,
  PluginSettingsRepository,
  PluginSettingsValues,
  Revisioned,
} from "@fdash-app/application";
import { type DomainError, domainError, err, ok, parsePluginId, type Result } from "@fdash-app/domain";
import { z } from "zod";
import { readJsonFile, writeJsonFileAtomic } from "../storage/atomic-json-file.ts";
import { defineVersionedFormat } from "../storage/versioned-format.ts";

/** The stored shape of `plugin-data/<id>/settings.json` (brief 10.2, ADR-0018, ADR-0019). */
const PLUGIN_SETTINGS_FORMAT = defineVersionedFormat({
  name: "plugin settings",
  schema: z.object({ revision: z.int().nonnegative(), values: z.record(z.string(), z.json()) }),
  currentVersion: 2,
  migrations: {
    // Version 2 adds the revision (settings edited in the UI, M5-3); a version 1 file is revision 1.
    1: (document) => ({ ...document, revision: 1 }),
  },
});

type Settings = Revisioned<PluginSettingsValues>;

/**
 * Settings of each plugin as a JSON file (`<config>/plugin-data/<id>/settings.json`), written
 * atomically by the server only (principle 5), with a revision (ADR-0019). Updates run one after
 * another; an unreadable file is an `IO_ERROR` and is never replaced. Its `details.reason` says only
 * why the file is unreadable, never any of its text (it may hold secrets, M5-28).
 */
export class JsonPluginSettingsRepository implements PluginSettingsRepository {
  readonly #folder: string;
  #queue: Promise<unknown> = Promise.resolve();
  #writes = 0;

  /** @param configFolder The configuration folder, which holds `plugin-data/`. */
  constructor(configFolder: string) {
    this.#folder = join(configFolder, "plugin-data");
  }

  async get(pluginId: string): Promise<Result<Settings, DomainError>> {
    const id = parsePluginId(pluginId);
    if (!id.ok) return id;
    const file = this.#file(id.value);
    const invalid = (reason: string) =>
      err(domainError("IO_ERROR", "Stored plugin settings are unreadable", { pluginId, reason }));
    let read: Awaited<ReturnType<typeof readJsonFile>>;
    try {
      read = await readJsonFile(file);
    } catch (error) {
      return invalid(errorCode(error));
    }
    if (read.status === "missing") return ok({ value: {}, revision: 0 });
    if (read.status === "invalid") return invalid(read.message);
    const decoded = PLUGIN_SETTINGS_FORMAT.decode(read.value);
    // A fixed reason: the file may hold secrets, which never go back to the UI (brief 8.8, M5-28).
    return decoded.ok
      ? ok({ value: decoded.value.values, revision: decoded.value.revision })
      : invalid("settings.json does not match the plugin settings format");
  }

  update(
    pluginId: string,
    change: PluginSettingsChange,
    baseRevision: number,
  ): Promise<Result<Settings, DomainError>> {
    const run = async (): Promise<Result<Settings, DomainError>> => {
      const current = await this.get(pluginId);
      if (!current.ok) return current;
      if (current.value.revision !== baseRevision) {
        return err(
          domainError("CONFLICT", "The plugin settings changed meanwhile", {
            currentRevision: current.value.revision,
          }),
        );
      }
      const merged: Record<string, unknown> = { ...current.value.value, ...change.set };
      for (const key of change.remove) delete merged[key];
      const values = JSON.parse(JSON.stringify(merged)) as Record<string, z.core.util.JSONType>;
      const revision = current.value.revision + 1;
      try {
        this.#writes += 1;
        await writeJsonFileAtomic(
          this.#file(pluginId),
          PLUGIN_SETTINGS_FORMAT.encode({ revision, values }),
          `${process.pid}-${this.#writes}`,
        );
      } catch (error) {
        return err(
          domainError("IO_ERROR", "The plugin settings could not be saved", { reason: errorCode(error) }),
        );
      }
      return ok({ value: values, revision });
    };
    const result = this.#queue.then(run, run);
    this.#queue = result;
    return result;
  }

  #file(pluginId: string): string {
    return join(this.#folder, pluginId, "settings.json");
  }
}

function errorCode(error: unknown): string {
  const code = error instanceof Error && "code" in error ? error.code : undefined;
  return typeof code === "string" ? code : "unknown";
}
