import {
  type DomainError,
  displayName,
  ok,
  type Result,
  type Root,
  type UserIdentity,
  type VfsPath,
} from "@fdash-app/domain";
import { type ReadDeps, readableProvider } from "./read-access.ts";

/**
 * The root a path is in: a configured root, or the mount a path inside an archive belongs to
 * (opened on demand, so a tab restored after a restart works). A mount is labelled with its source
 * file's name.
 */
export class GetRoot {
  readonly #deps: ReadDeps;

  constructor(deps: ReadDeps) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity, path: VfsPath): Promise<Result<Root, DomainError>> {
    const provider = await readableProvider(this.#deps, identity, path);
    if (!provider.ok) return provider;
    const configured = this.#deps.resolver
      .configuredRoots()
      .find((root) => root.path.equals(provider.value.root));
    if (configured !== undefined) return ok(configured);
    const sourceName = path.mount?.source.name;
    return ok({
      path: provider.value.root,
      label: sourceName === undefined ? provider.value.root.toString() : displayName(sourceName),
      capabilities: provider.value.capabilities(),
    });
  }
}
