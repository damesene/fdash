import { join } from "node:path";
import type { PluginSettingsRepository } from "@fdash-app/application";
import { type DomainError, domainError, err, ok, parsePluginId, type Result } from "@fdash-app/domain";
import { z } from "zod";
import { readJsonFile, writeJsonFileAtomic } from "../storage/atomic-json-file.ts";
import { defineVersionedFormat } from "../storage/versioned-format.ts";

/** The stored shape of `plugin-data/<id>/settings.json` (brief 10.2, ADR-0018). */
const PLUGIN_SETTINGS_FORMAT = defineVersionedFormat({
  name: "plugin settings",
  schema: z.object({ values: z.record(z.string(), z.json()) }),
  currentVersion: 1,
  migrations: {},
});

type Settings = Readonly<Record<string, unknown>>;

/**
 * Settings of each plugin as a JSON file (`<config>/plugin-data/<id>/settings.json`), written
 * atomically by the server only (principle 5). Updates run one after another; an unreadable file is
 * an `IO_ERROR` and is never replaced.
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
    if (read.status === "missing") return ok({});
    if (read.status === "invalid") return invalid(read.message);
    const decoded = PLUGIN_SETTINGS_FORMAT.decode(read.value);
    return decoded.ok ? ok(decoded.value.values) : invalid(decoded.error.message);
  }

  update(pluginId: string, patch: Settings): Promise<Result<Settings, DomainError>> {
    const run = async (): Promise<Result<Settings, DomainError>> => {
      const current = await this.get(pluginId);
      if (!current.ok) return current;
      const values = JSON.parse(JSON.stringify({ ...current.value, ...patch })) as Record<
        string,
        z.core.util.JSONType
      >;
      try {
        this.#writes += 1;
        await writeJsonFileAtomic(
          this.#file(pluginId),
          PLUGIN_SETTINGS_FORMAT.encode({ values }),
          `${process.pid}-${this.#writes}`,
        );
      } catch (error) {
        return err(
          domainError("IO_ERROR", "The plugin settings could not be saved", { reason: errorCode(error) }),
        );
      }
      return ok(values);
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
