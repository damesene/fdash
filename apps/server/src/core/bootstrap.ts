import { type IdentityProvider, ListRoots, type Logger, type RootRegistry } from "@fdash/application";

/**
 * Everything the core needs from the outside world, as ports. The composition root (this app's
 * `main.ts`, or a future desktop shell) chooses the implementations.
 */
export interface CoreDependencies {
  readonly roots: RootRegistry;
  readonly identity: IdentityProvider;
  readonly logger: Logger;
}

/** The wired core: use cases plus the ports a transport needs directly. */
export interface Core {
  readonly identity: IdentityProvider;
  readonly logger: Logger;
  readonly useCases: {
    readonly listRoots: ListRoots;
  };
}

/**
 * Wires use cases from ports. Transport-agnostic and cheap: no scanning, no plugin activation and no
 * network calls happen here (brief 14, startup constraint).
 */
export function createCore(deps: CoreDependencies): Core {
  return {
    identity: deps.identity,
    logger: deps.logger,
    useCases: {
      listRoots: new ListRoots({ roots: deps.roots }),
    },
  };
}
