import type { z } from "zod";

/**
 * A stored JSON format with a `schemaVersion` (D1, ADR-0018): JSON state files and the JSON
 * columns in SQLite (`plan_json`, `draft_json`, `task_json`, ...) all go through one of these.
 *
 * - `encode` writes the current version.
 * - `decode` reads any known version: older documents run through the migrations one version at a
 *   time, then the current schema validates the result. A missing `schemaVersion` is version 0
 *   (data written before versioning).
 * - A newer version than this build knows, an unknown version or a failed migration or validation
 *   is a {@link StoredFormatError} that names the format, so startup can stop with a clear message
 *   or, for an interrupted job, mark it not resumable with that explanation.
 */
export interface VersionedFormat<T> {
  readonly name: string;
  readonly currentVersion: number;
  encode(value: T): Record<string, unknown>;
  decode(raw: unknown): StoredFormatResult<T>;
}

export interface StoredFormatError {
  readonly format: string;
  readonly message: string;
}

export type StoredFormatResult<T> =
  | { readonly ok: true; readonly value: T; readonly migratedFrom?: number }
  | { readonly ok: false; readonly error: StoredFormatError };

/** Turns a document of version `n` (without `schemaVersion`) into version `n + 1`. */
export type Migration = (document: Record<string, unknown>) => Record<string, unknown>;

export interface VersionedFormatDefinition<S extends z.ZodType> {
  readonly name: string;
  /** Validates the current version, without the `schemaVersion` field. */
  readonly schema: S;
  readonly currentVersion: number;
  /** `migrations[n]` upgrades version `n` to `n + 1`; one per version below the current one. */
  readonly migrations: Readonly<Record<number, Migration>>;
}

export function defineVersionedFormat<S extends z.ZodType>(
  definition: VersionedFormatDefinition<S>,
): VersionedFormat<z.output<S>> {
  const { name, schema, currentVersion, migrations } = definition;
  const fail = (message: string): StoredFormatResult<z.output<S>> => ({
    ok: false,
    error: { format: name, message: `${name}: ${message}` },
  });
  return {
    name,
    currentVersion,
    encode: (value) => ({ schemaVersion: currentVersion, ...(value as Record<string, unknown>) }),
    decode: (raw) => {
      if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
        return fail("expected a JSON object");
      }
      const { schemaVersion = 0, ...document } = raw as Record<string, unknown>;
      if (typeof schemaVersion !== "number" || !Number.isInteger(schemaVersion) || schemaVersion < 0) {
        return fail(`invalid schemaVersion ${JSON.stringify(schemaVersion)}`);
      }
      if (schemaVersion > currentVersion) {
        return fail(
          `schemaVersion ${schemaVersion} is newer than this fdash build reads (${currentVersion})`,
        );
      }
      let current: Record<string, unknown> = document;
      for (let version = schemaVersion; version < currentVersion; version += 1) {
        const migrate = migrations[version];
        if (migrate === undefined) {
          return fail(`no migration from schemaVersion ${version}`);
        }
        try {
          current = migrate(current);
        } catch (error) {
          return fail(`migration from schemaVersion ${version} failed: ${String(error)}`);
        }
      }
      const parsed = schema.safeParse(current);
      if (!parsed.success) {
        const issues = parsed.error.issues.map(
          (issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`,
        );
        return fail(`invalid data (${issues.join("; ")})`);
      }
      return schemaVersion === currentVersion
        ? { ok: true, value: parsed.data }
        : { ok: true, value: parsed.data, migratedFrom: schemaVersion };
    },
  };
}
