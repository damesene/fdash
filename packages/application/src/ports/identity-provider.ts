import type { DomainError, Result, UserIdentity } from "@fdash/domain";

/**
 * What the transport knows about a request, without framework types. A desktop transport may pass
 * no headers at all.
 */
export interface RequestMeta {
  /** Header names in lower case. */
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly remoteAddress?: string;
}

/**
 * Resolves who performs a request. v1 ships `SingleUserIdentityProvider` (always `owner`); a later
 * `ProxyHeaderIdentityProvider` can read a trusted proxy header without changing any use case.
 *
 * Errors: `PERMISSION_DENIED` when the request cannot be attributed to a user.
 */
export interface IdentityProvider {
  identify(request: RequestMeta): Result<UserIdentity, DomainError>;
}
