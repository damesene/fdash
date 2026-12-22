import {
  type DomainError,
  domainError,
  err,
  ok,
  type ProviderId,
  type Result,
  type Root,
  type UserIdentity,
  VfsPath,
} from "@fdash-app/domain";
import { detectVfsProviders, signatureLength } from "../mounts/detect-vfs-providers.ts";
import { SOURCE_CHANGED_REASON } from "../mounts/mount-calls.ts";
import type { VfsProviderDeclaration } from "../plugins.ts";
import type { PluginRegistry } from "../ports/plugin-registry.ts";
import type { VfsProvider } from "../ports/vfs-provider.ts";
import { type ReadDeps, readableProvider } from "./read-access.ts";

/** Dependencies of the mount use cases: reading files plus the enabled plugins' providers. */
export interface MountDeps extends ReadDeps {
  readonly plugins: Pick<PluginRegistry, "vfsProviders">;
}

export interface MountProviderChoice {
  readonly id: ProviderId;
  readonly label: string;
}

/** Providers that can open a file: Enter uses the first of `onEnter`, "Open as" lists `openAs` too. */
export interface MountProviderChoices {
  readonly onEnter: readonly MountProviderChoice[];
  readonly openAs: readonly MountProviderChoice[];
}

/**
 * Which providers of enabled plugins can open a file as a folder (brief 8.6): by extension,
 * confirmed by a declared signature, read from the first bytes of the file. A folder or another
 * non-file has none.
 */
export class ListMountProviders {
  readonly #deps: MountDeps;

  constructor(deps: MountDeps) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity, source: VfsPath): Promise<Result<MountProviderChoices, DomainError>> {
    const detected = await detect(this.#deps, identity, source);
    if (!detected.ok) return detected;
    return ok({ onEnter: detected.value.onEnter.map(choice), openAs: detected.value.openAs.map(choice) });
  }
}

/**
 * Opens a file as a folder (Enter on an archive, "Open as"): with the given provider when it can
 * open the file, else the best Enter match. The mount starts idle and stays open while a client's
 * tabs report it (`mounts.inUse`) or a job reads from it.
 */
export class OpenMount {
  readonly #deps: MountDeps;

  constructor(deps: MountDeps) {
    this.#deps = deps;
  }

  async execute(
    identity: UserIdentity,
    source: VfsPath,
    providerId?: ProviderId,
  ): Promise<Result<Root, DomainError>> {
    const detected = await detect(this.#deps, identity, source);
    if (!detected.ok) return detected;
    const candidates = [...detected.value.onEnter, ...detected.value.openAs];
    const chosen =
      providerId === undefined
        ? detected.value.onEnter[0]
        : candidates.find((candidate) => candidate.providerId === providerId);
    if (chosen === undefined) {
      return err(
        domainError("UNSUPPORTED", "No enabled plugin can open this file as a folder", {
          path: source.toString(),
          ...(providerId === undefined ? {} : { providerId }),
        }),
      );
    }
    const root = VfsPath.mountRoot({ source, providerId: chosen.providerId });
    if (!root.ok) return root;
    const opened = await this.#deps.resolver.root(root.value);
    if (!opened.ok) return opened;
    // A mount still open from before the archive was replaced closes on its first listing: open
    // the new archive then, instead of showing the user a closed mount.
    const provider = await this.#deps.resolver.provider(root.value);
    const probe = provider.ok ? await provider.value.list(root.value) : provider;
    return !probe.ok && probe.error.details?.reason === SOURCE_CHANGED_REASON
      ? this.#deps.resolver.root(root.value)
      : opened;
  }
}

async function detect(
  deps: MountDeps,
  identity: UserIdentity,
  source: VfsPath,
): Promise<Result<{ onEnter: VfsProviderDeclaration[]; openAs: VfsProviderDeclaration[] }, DomainError>> {
  const provider = await readableProvider(deps, identity, source);
  if (!provider.ok) return provider;
  const entry = await provider.value.stat(source);
  if (!entry.ok) return entry;
  const declarations = await deps.plugins.vfsProviders();
  if (!declarations.ok) return declarations;
  const name = source.name;
  if (entry.value.kind !== "file" || name === undefined || declarations.value.length === 0) {
    return ok({ onEnter: [], openAs: [] });
  }
  const head = await readHead(provider.value, source, signatureLength(declarations.value));
  if (!head.ok) return head;
  const found = detectVfsProviders(name, head.value, declarations.value);
  return ok({ onEnter: [...found.onEnter], openAs: [...found.openAs] });
}

/** The first `length` bytes of a file (fewer when it is shorter). */
async function readHead(
  provider: VfsProvider,
  path: VfsPath,
  length: number,
): Promise<Result<Uint8Array, DomainError>> {
  if (length === 0) return ok(new Uint8Array(0));
  const data = await provider.read(path, { start: 0, end: length });
  if (!data.ok) return data;
  const head = new Uint8Array(length);
  let filled = 0;
  try {
    for await (const chunk of data.value) {
      const take = chunk.subarray(0, length - filled);
      head.set(take, filled);
      filled += take.length;
      if (filled >= length) break;
    }
  } catch {
    return err(domainError("IO_ERROR", "The file could not be read", { path: path.toString() }));
  }
  return ok(head.subarray(0, filled));
}

function choice(declaration: VfsProviderDeclaration): MountProviderChoice {
  return { id: declaration.providerId, label: declaration.label };
}
