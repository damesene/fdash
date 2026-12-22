import type { DomainError, Result, UserIdentity } from "@fdash-app/domain";

/**
 * What the transport knows about a request, without framework types. A desktop transport may pass
 * no headers at all.
 */
export interface RequestMeta {
  /**
   * Header names in lower case. Every value is kept, so a provider can reject a request that carries
   * an identity header twice.
   */
  readonly headers: Readonly<Record<string, readonly string[]>>;
  readonly remoteAddress?: string;
}

/**
 * Resolves who performs a request. v1 ships `SingleUserIdentityProvider` (always `owner`); a later
 * `ProxyHeaderIdentityProvider` can read a trusted proxy header without changing any use case.
 *
 * Promises:
 * - `UserIdentity.id` is an opaque, filesystem-safe `UserId` (`parseUserId`). Implementations map an
 *   external name (for example `jane.doe@example.org` from a proxy header) to such an id, for example
 *   through a stored mapping or a hash, and put the external name in `displayName`.
 * - Asynchronous, so an implementation may look up a user store or validate a token.
 *
 * Errors: `PERMISSION_DENIED` when the request cannot be attributed to a user.
 */
export interface IdentityProvider {
  identify(request: RequestMeta): Promise<Result<UserIdentity, DomainError>>;
}
