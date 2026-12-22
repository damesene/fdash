import {
  type DomainError,
  domainError,
  err,
  OWNER_IDENTITY,
  ok,
  parseUserId,
  type Result,
  type UserIdentity,
} from "@fdash-app/domain";
import type { IdentityProvider, RequestMeta } from "../ports/identity-provider.ts";

/**
 * Identifies the user from the `x-test-user` header, falling back to a default identity. Lets tests
 * act as two different users to prove owner isolation. Follows the port's promises: the header value
 * must be a valid `UserId` and must appear once.
 */
export class FakeIdentityProvider implements IdentityProvider {
  readonly #fallback: UserIdentity | null;

  /** `fallback: null` rejects requests without the header. */
  constructor(fallback: UserIdentity | null = OWNER_IDENTITY) {
    this.#fallback = fallback;
  }

  async identify(request: RequestMeta): Promise<Result<UserIdentity, DomainError>> {
    const values = request.headers["x-test-user"] ?? [];
    if (values.length > 1) {
      return err(domainError("PERMISSION_DENIED", "Ambiguous test user"));
    }
    const header = values[0];
    if (header !== undefined) {
      const id = parseUserId(header);
      return id.ok
        ? ok({ id: id.value, displayName: header })
        : err(domainError("PERMISSION_DENIED", "Invalid test user"));
    }
    return this.#fallback === null
      ? err(domainError("PERMISSION_DENIED", "No test user"))
      : ok(this.#fallback);
  }
}
