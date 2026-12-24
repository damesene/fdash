import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type FsCalls, LocalRootRegistry } from "@fdash-app/adapters-node";
import { type DomainError, domainError, type Result } from "@fdash-app/domain";

/** On disk, never in the OS temp directory, which may be memory-backed (AGENTS.md). */
const BASE = fileURLToPath(new URL("../../../../.test-tmp/", import.meta.url));

export interface LocalRoots {
  /** OS path of the folder that holds the roots `media` and `backup`. */
  readonly path: string;
  readonly roots: LocalRootRegistry;
  remove(): void;
}

/** The roots `media` and `backup` as real folders, as different devices when `apart`. */
export function localRoots(
  prefix: string,
  options: { readonly fsFor?: (rootId: string) => FsCalls; readonly apart?: boolean } = {},
): LocalRoots {
  mkdirSync(BASE, { recursive: true });
  const path = mkdtempSync(join(BASE, `${prefix}-`));
  const configs = ["media", "backup"].map((id) => ({ id, path: join(path, id), writable: true }));
  for (const config of configs) mkdirSync(config.path);
  const Registry = options.apart === true ? RootsOnTwoDevices : LocalRootRegistry;
  return {
    path,
    roots: new Registry(configs, process.platform, new Map(), options.fsFor),
    remove: () => rmSync(path, { recursive: true, force: true }),
  };
}

/** Two folders of one disk that answer like roots on two disks: no rename leads across. */
class RootsOnTwoDevices extends LocalRootRegistry {
  override sameDevice(...[a, b]: Parameters<LocalRootRegistry["sameDevice"]>): Promise<boolean> {
    return a.rootId === b.rootId ? super.sameDevice(a, b) : Promise.resolve(false);
  }

  override async renameAcrossRoots(): Promise<Result<void, DomainError>> {
    return { ok: false, error: domainError("UNSUPPORTED", "Two devices") };
  }
}
