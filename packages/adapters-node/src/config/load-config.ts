import { readFile } from "node:fs/promises";
import { posix, win32 } from "node:path";
import type { InstanceConfig } from "@fdash-app/application";
import { CONFIG_VERSION, type FdashConfig, FdashConfigSchema } from "@fdash-app/contracts";
import { parse as parseYaml } from "yaml";

/** Why configuration could not be loaded. `message` is meant for the operator, verbatim. */
export interface ConfigError {
  readonly message: string;
}

export type ConfigResult =
  { readonly ok: true; readonly config: FdashConfig } | { readonly ok: false; readonly error: ConfigError };

export interface ConfigSource {
  /** Path of `fdash.yaml`. A missing file is allowed when the environment provides the roots. */
  readonly file: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Whose path rules decide whether a root's path is absolute (tests use another OS's). */
  readonly platform?: NodeJS.Platform;
}

/**
 * Loads `fdash.yaml`, applies the environment overrides of brief section 13 and validates the
 * result. Never throws for operator mistakes: they are returned with a message that names the file
 * and the problem.
 */
export async function loadConfig(source: ConfigSource): Promise<ConfigResult> {
  const raw = await readYaml(source.file);
  if (!raw.ok) {
    return raw;
  }
  const overridden = applyEnvOverrides(raw.value, source.env);
  if (!overridden.ok) {
    return overridden;
  }
  const migrated = migrateConfig(overridden.value, source.file);
  if (!migrated.ok) {
    return migrated;
  }
  const parsed = FdashConfigSchema.safeParse(migrated.value);
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((issue) => `  - ${issue.path.length > 0 ? issue.path.join(".") : "(root)"}: ${issue.message}`)
      .join("\n");
    return {
      ok: false,
      error: { message: `Invalid configuration (${source.file} and FDASH_* variables):\n${problems}` },
    };
  }
  const duplicate = parsed.data.roots.find(
    (root, index) => parsed.data.roots.findIndex((other) => other.id === root.id) !== index,
  );
  if (duplicate !== undefined) {
    return {
      ok: false,
      error: {
        message: `Invalid configuration (${source.file}):\n  - roots: Duplicate root id '${duplicate.id}'`,
      },
    };
  }
  // A relative root would depend on the folder the process was started from (the desktop app's
  // is wherever the OS starts it); `C:\data`, `\\server\share` and `/data` are absolute.
  const isAbsolute = (source.platform ?? process.platform) === "win32" ? win32.isAbsolute : posix.isAbsolute;
  const relative = parsed.data.roots.find((root) => !isAbsolute(root.path));
  if (relative !== undefined) {
    return {
      ok: false,
      error: {
        message: `Invalid configuration (${source.file} and FDASH_* variables):\n  - roots: The path '${relative.path}' of root '${relative.id}' must be absolute`,
      },
    };
  }
  return { ok: true, config: parsed.data };
}

/**
 * Brings older `fdash.yaml` formats to {@link CONFIG_VERSION}. A file without `version` predates
 * versioning and has the same shape as version 1. A newer version than this build knows is an
 * error (the operator downgraded), never guessed.
 */
function migrateConfig(raw: Record<string, unknown>, file: string): Step<Record<string, unknown>> {
  const version = raw.version ?? CONFIG_VERSION;
  if (version === CONFIG_VERSION) {
    return { ok: true, value: { ...raw, version } };
  }
  return {
    ok: false,
    error: {
      message: `${file} has version ${JSON.stringify(version)}; this fdash build reads version ${CONFIG_VERSION} and older`,
    },
  };
}

type Step<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: ConfigError };

async function readYaml(file: string): Promise<Step<Record<string, unknown>>> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (isNodeError(error) && error.code === "ENOENT") {
      return { ok: true, value: {} };
    }
    return { ok: false, error: { message: `Cannot read ${file}: ${String(error)}` } };
  }
  let value: unknown;
  try {
    value = parseYaml(text);
  } catch (error) {
    return { ok: false, error: { message: `${file} is not valid YAML: ${String(error)}` } };
  }
  if (value === null || value === undefined) {
    return { ok: true, value: {} };
  }
  if (!isRecord(value)) {
    return { ok: false, error: { message: `${file} must contain a mapping at the top level` } };
  }
  return { ok: true, value };
}

function applyEnvOverrides(
  raw: Record<string, unknown>,
  env: Readonly<Record<string, string | undefined>>,
): Step<Record<string, unknown>> {
  const server: Record<string, unknown> = isRecord(raw.server) ? { ...raw.server } : {};
  const result: Record<string, unknown> = { ...raw };
  if (env.FDASH_HOST !== undefined) server.host = env.FDASH_HOST;
  if (env.FDASH_PORT !== undefined) {
    const port = Number(env.FDASH_PORT);
    if (!Number.isInteger(port)) {
      return { ok: false, error: { message: `FDASH_PORT must be an integer, got '${env.FDASH_PORT}'` } };
    }
    server.port = port;
  }
  if (env.FDASH_PUBLIC_URL !== undefined) server.publicUrl = env.FDASH_PUBLIC_URL;
  if (env.FDASH_LOG_LEVEL !== undefined) server.logLevel = env.FDASH_LOG_LEVEL;
  if (Object.keys(server).length > 0) result.server = server;
  const roots = env.FDASH_ROOTS;
  if (roots !== undefined) {
    const parsed = parseCompactRoots(roots);
    if (!parsed.ok) {
      return parsed;
    }
    result.roots = parsed.value;
  }
  return { ok: true, value: result };
}

interface CompactRoot {
  id: string;
  path: string;
  writable: boolean;
  windowsNames?: true;
}

/**
 * `media=/data/media:rw,backup=/data/backup:ro,nas=/data/nas:rw:windows`; the mode suffix is
 * optional (default `rw`), a final `:windows` declares Windows name rules (`windowsNames`, G45).
 * Suffixes are taken from the end only, so a Windows path keeps its drive colon
 * (`media=D:\Media:ro`); a path that itself ends in `:ro`, `:rw` or `:windows` needs a trailing
 * `:rw` or `:ro` of its own.
 */
export function parseCompactRoots(text: string): Step<CompactRoot[]> {
  const roots: CompactRoot[] = [];
  for (const item of text
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0)) {
    const equals = item.indexOf("=");
    if (equals <= 0) {
      return {
        ok: false,
        error: { message: `FDASH_ROOTS entry '${item}' must look like id=/path[:rw|:ro][:windows]` },
      };
    }
    const id = item.slice(0, equals);
    let path = item.slice(equals + 1);
    let writable = true;
    const windowsNames = path.endsWith(":windows");
    if (windowsNames) path = path.slice(0, -":windows".length);
    const mode = /:(rw|ro)$/.exec(path);
    if (mode !== null) {
      writable = mode[1] === "rw";
      path = path.slice(0, -3);
    }
    roots.push({ id, path, writable, ...(windowsNames ? { windowsNames } : {}) });
  }
  return { ok: true, value: roots };
}

/** The part of the configuration the core sees (no transport settings, no OS paths). */
export function toInstanceConfig(config: FdashConfig): InstanceConfig {
  return {
    jobs: { ...config.jobs, maxWriteFileBytes: config.plans.maxWriteFileKilobytes * 1024 },
    plans: {
      ttlMinutes: config.plans.ttlMinutes,
      maxPerUser: config.plans.maxPerUser,
      maxTotalMegabytes: config.plans.maxTotalMegabytes,
    },
    uploads: config.uploads,
    plugins: config.plugins,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}
