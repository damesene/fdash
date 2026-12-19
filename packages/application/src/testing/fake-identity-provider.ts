import {
  type DomainError,
  domainError,
  err,
  OWNER_IDENTITY,
  ok,
  type Result,
  type UserId,
  type UserIdentity,
} from "@fdash/domain";
import type { IdentityProvider, RequestMeta } from "../ports/identity-provider.ts";

/**
 * Identifies the user from the `x-test-user` header, falling back to a default identity. Lets tests
 * act as two different users to prove owner isolation.
 */
export class FakeIdentityProvider implements IdentityProvider {
  readonly #fallback: UserIdentity | undefined;

  constructor(fallback: UserIdentity | undefined = OWNER_IDENTITY) {
    this.#fallback = fallback;
  }

  identify(request: RequestMeta): Result<UserIdentity, DomainError> {
    const header = request.headers["x-test-user"];
    if (header !== undefined) {
      return ok({ id: header as UserId, displayName: header });
    }
    return this.#fallback === undefined
      ? err(domainError("PERMISSION_DENIED", "No test user"))
      : ok(this.#fallback);
  }
}
