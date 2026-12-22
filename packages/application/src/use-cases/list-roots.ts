import type { Root, UserIdentity } from "@fdash-app/domain";
import type { AccessPolicy } from "../ports/access-policy.ts";
import type { RootRegistry } from "../ports/root-registry.ts";

/** Lists the configured roots the user may read, in configuration order. */
export class ListRoots {
  readonly #roots: RootRegistry;
  readonly #access: AccessPolicy;

  constructor(deps: { readonly roots: RootRegistry; readonly access: AccessPolicy }) {
    this.#roots = deps.roots;
    this.#access = deps.access;
  }

  async execute(identity: UserIdentity): Promise<readonly Root[]> {
    const visible: Root[] = [];
    for (const root of this.#roots.list()) {
      const allowed = await this.#access.check(identity, "read", { kind: "root", rootId: root.path.rootId });
      if (allowed.ok) visible.push(root);
    }
    return visible;
  }
}
