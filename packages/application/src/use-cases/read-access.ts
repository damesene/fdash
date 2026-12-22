import type { DomainError, Result, UserIdentity, VfsPath } from "@fdash-app/domain";
import type { RootResolver } from "../mounts/root-resolver.ts";
import type { AccessPolicy } from "../ports/access-policy.ts";
import type { VfsProvider } from "../ports/vfs-provider.ts";

/** Dependencies of the use cases that read files. */
export interface ReadDeps {
  readonly resolver: RootResolver;
  readonly access: AccessPolicy;
}

/** Asks the access policy for `read` on `path`, then resolves its provider (opening mounts). */
export async function readableProvider(
  deps: ReadDeps,
  identity: UserIdentity,
  path: VfsPath,
): Promise<Result<VfsProvider, DomainError>> {
  const allowed = await deps.access.check(identity, "read", { kind: "path", path });
  if (!allowed.ok) return allowed;
  return deps.resolver.provider(path);
}
