import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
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
  /** Every item by its path as text, with the content of files. */
  tree(): Record<string, string>;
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
    tree: () => {
      const tree: Record<string, string> = {};
      const visit = (folder: string) => {
        for (const entry of readdirSync(join(path, folder), { withFileTypes: true })) {
          const at = `${folder}/${entry.name}`;
          if (entry.isDirectory()) {
            tree[at] = "directory";
            visit(at);
          } else tree[at] = entry.isFile() ? `file ${readFileSync(join(path, at), "utf8")}` : "symlink";
        }
      };
      for (const { id } of configs) visit(`/${id}`);
      return tree;
    },
    remove: () => rmSync(path, { recursive: true, force: true }),
  };
}

/**
 * The same calls without the requests to write to the disk itself, most of the time of a small file. A
 * killed process does not need them, only a power cut does, which no test here plays. What asks for
 * them, and in which order, is proved by `step-order`.
 */
export function withoutDiskSync(fs: FsCalls): FsCalls {
  return replacing(fs, "open", async (...args: Parameters<FsCalls["open"]>) =>
    replacing(await fs.open(...args), "sync", async () => undefined),
  );
}

/** `object` with one other method; the rest runs on the object itself, private fields included. */
function replacing<T extends object, K extends keyof T>(object: T, name: K, method: T[K]): T {
  return new Proxy(object, {
    get: (target, key) => {
      if (key === name) return method;
      const value: unknown = Reflect.get(target, key);
      return typeof value === "function" ? (value.bind(target) as unknown) : value;
    },
  });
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
