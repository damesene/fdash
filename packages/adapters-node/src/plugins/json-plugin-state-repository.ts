import { join } from "node:path";
import type { PluginStateRecord, PluginStateRepository, Revisioned } from "@fdash-app/application";
import { type DomainError, domainError, err, ok, type Result } from "@fdash-app/domain";
import { z } from "zod";
import { readJsonFile, writeJsonFileAtomic } from "../storage/atomic-json-file.ts";
import { revisionConflict } from "../storage/per-user-json-file.ts";
import { defineVersionedFormat } from "../storage/versioned-format.ts";

/** The stored shape of `plugins/state.json` (brief 10.2, ADR-0018, ADR-0019). */
const StoredPluginStateSchema = z.object({
  revision: z.int().positive(),
  plugins: z.array(
    z.object({
      id: z.string().min(1),
      enabled: z.boolean(),
      disabledBy: z.enum(["owner", "crashes"]).optional(),
      reason: z.string().optional(),
      crashCount: z.int().nonnegative(),
      installedVersion: z.string().min(1).optional(),
    }),
  ),
});

export const PLUGIN_STATE_FORMAT = defineVersionedFormat({
  name: "plugin state",
  schema: StoredPluginStateSchema,
  currentVersion: 1,
  migrations: {},
});

type Stored = Revisioned<readonly PluginStateRecord[]>;
const EMPTY: Stored = { value: [], revision: 0 };

/**
 * Global plugin state as one JSON file (`<config>/plugins/state.json`), written atomically by the
 * server only (principle 5). Writes run one after another; an invalid file is an `IO_ERROR` naming
 * it and is never replaced.
 */
export class JsonPluginStateRepository implements PluginStateRepository {
  readonly #file: string;
  #queue: Promise<unknown> = Promise.resolve();
  #writes = 0;

  /** @param configFolder The configuration folder, which holds `plugins/`. */
  constructor(configFolder: string) {
    this.#file = join(configFolder, "plugins", "state.json");
  }

  async load(): Promise<Result<Stored, DomainError>> {
    const invalid = (reason: string) =>
      err(
        domainError("IO_ERROR", "Stored plugin state is unreadable", { file: "plugins/state.json", reason }),
      );
    let read: Awaited<ReturnType<typeof readJsonFile>>;
    try {
      read = await readJsonFile(this.#file);
    } catch (error) {
      return invalid(errorCode(error));
    }
    if (read.status === "missing") return ok(EMPTY);
    if (read.status === "invalid") return invalid(read.message);
    const decoded = PLUGIN_STATE_FORMAT.decode(read.value);
    if (!decoded.ok) return invalid(decoded.error.message);
    return ok({ value: decoded.value.plugins.map(fromStored), revision: decoded.value.revision });
  }

  replace(records: readonly PluginStateRecord[], baseRevision: number): Promise<Result<Stored, DomainError>> {
    const run = async (): Promise<Result<Stored, DomainError>> => {
      const current = await this.load();
      if (!current.ok) return current;
      if (current.value.revision !== baseRevision) {
        return err(revisionConflict("plugin state", current.value.revision));
      }
      const next: Stored = { value: records, revision: baseRevision + 1 };
      try {
        this.#writes += 1;
        await writeJsonFileAtomic(
          this.#file,
          PLUGIN_STATE_FORMAT.encode({ revision: next.revision, plugins: next.value.map(toStored) }),
          `${process.pid}-${this.#writes}`,
        );
      } catch (error) {
        return err(
          domainError("IO_ERROR", "The plugin state could not be saved", { reason: errorCode(error) }),
        );
      }
      return ok(next);
    };
    const result = this.#queue.then(run, run);
    this.#queue = result;
    return result;
  }
}

function fromStored(stored: z.output<typeof StoredPluginStateSchema>["plugins"][number]): PluginStateRecord {
  return {
    id: stored.id,
    enabled: stored.enabled,
    crashCount: stored.crashCount,
    ...(stored.disabledBy === undefined ? {} : { disabledBy: stored.disabledBy }),
    ...(stored.reason === undefined ? {} : { reason: stored.reason }),
    ...(stored.installedVersion === undefined ? {} : { installedVersion: stored.installedVersion }),
  };
}

function toStored(record: PluginStateRecord): z.input<typeof StoredPluginStateSchema>["plugins"][number] {
  return fromStored(record);
}

function errorCode(error: unknown): string {
  const code = error instanceof Error && "code" in error ? error.code : undefined;
  return typeof code === "string" ? code : "unknown";
}
