import { createWriteStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import {
  checkManifest,
  type PluginHostOffer,
  type PluginManifestInfo,
  type PluginPackageUpload,
} from "@fdash-app/application";
import { type DomainError, domainError, err, ok, type Result } from "@fdash-app/domain";
import { readJsonFile } from "../../storage/atomic-json-file.ts";
import { readPluginPackage } from "../fs-plugin-discovery.ts";
import { manifestFromJson } from "../manifest-mapping.ts";
import { extractZip } from "./zip-extract.ts";

/** Limits of an uploaded plugin package (decisions log "M5 L4: plugin package limits"). */
export interface PluginPackageLimits {
  /** Size of the uploaded archive. */
  readonly maxPackageBytes: number;
  readonly maxEntries: number;
  readonly maxUnpackedBytes: number;
  /** How long a staged package waits for the owner's confirmation. */
  readonly stagedTtlMs: number;
}

export const PLUGIN_PACKAGE_LIMITS: PluginPackageLimits = {
  maxPackageBytes: 64 * 1024 * 1024,
  maxEntries: 10_000,
  maxUnpackedBytes: 256 * 1024 * 1024,
  stagedTtlMs: 30 * 60_000,
};

/** Writes the uploaded bytes to `file`, refusing more than `maxBytes` (`VALIDATION_ERROR`). */
export async function receivePackage(
  upload: PluginPackageUpload,
  file: string,
  maxBytes: number,
): Promise<Result<void, DomainError>> {
  const tooLarge = () =>
    err(
      domainError("VALIDATION_ERROR", `A plugin package may have at most ${maxBytes} bytes`, {
        maxBytes,
      }),
    );
  if (upload.sizeBytes !== undefined && upload.sizeBytes > maxBytes) return tooLarge();
  let received = 0;
  let exceeded = false;
  async function* limited(): AsyncGenerator<Uint8Array> {
    for await (const chunk of upload.data) {
      received += chunk.byteLength;
      if (received > maxBytes) {
        exceeded = true;
        return;
      }
      yield chunk;
    }
  }
  await pipeline(limited(), createWriteStream(file, { flags: "wx" }));
  return exceeded ? tooLarge() : ok();
}

/**
 * Unpacks a received package into `folder` and reads it: the manifest at the top or in one
 * folder at the top (`<id>/manifest.json`, brief 8.2), the same checks as discovery, and the
 * rules this fdash has for manifests (SDK range, capabilities). Answers the package's folder and
 * manifest.
 */
export async function unpackPackage(
  archive: string,
  folder: string,
  limits: PluginPackageLimits,
  offer: PluginHostOffer,
): Promise<Result<{ readonly root: string; readonly manifest: PluginManifestInfo }, DomainError>> {
  const extracted = await extractZip(archive, folder, {
    maxEntries: limits.maxEntries,
    maxTotalBytes: limits.maxUnpackedBytes,
  });
  if (!extracted.ok) return extracted;
  const root = await packageRoot(folder);
  if (root === undefined) {
    return err(domainError("VALIDATION_ERROR", "The package has no manifest.json at its top"));
  }
  const raw = await readJsonFile(join(root, "manifest.json"));
  if (raw.status !== "read") return err(domainError("VALIDATION_ERROR", "manifest.json is not valid JSON"));
  const parsed = manifestFromJson(raw.value);
  if (!parsed.ok) return parsed;
  const read = await readPluginPackage("installed", root, parsed.value.id, parsed.value.version);
  if (read.kind === "invalid") return err(read.problem);
  const problems = checkManifest(read.manifest, offer);
  if (problems[0] !== undefined) {
    return err(
      domainError("VALIDATION_ERROR", `The plugin cannot run on this fdash: ${problems[0]}`, {
        problems: problems.slice(0, 10),
      }),
    );
  }
  return ok({ root, manifest: read.manifest });
}

/** The folder holding `manifest.json`: the top, or its only sub-folder. */
async function packageRoot(folder: string): Promise<string | undefined> {
  if (await isFile(join(folder, "manifest.json"))) return folder;
  const entries = await readdir(folder, { withFileTypes: true });
  const [only, ...more] = entries;
  if (only === undefined || more.length > 0 || !only.isDirectory()) return undefined;
  const inner = join(folder, only.name);
  return (await isFile(join(inner, "manifest.json"))) ? inner : undefined;
}

export async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

export async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}
