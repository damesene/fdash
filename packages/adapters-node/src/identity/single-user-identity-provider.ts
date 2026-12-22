import type { IdentityProvider, RequestMeta } from "@fdash-app/application";
import { type DomainError, OWNER_IDENTITY, ok, type Result, type UserIdentity } from "@fdash-app/domain";

/**
 * v1 identity: every request is the built-in user `owner`. fdash has no authentication of its own
 * and reads no identity headers; it must run behind a protecting reverse proxy.
 */
export class SingleUserIdentityProvider implements IdentityProvider {
  async identify(_request: RequestMeta): Promise<Result<UserIdentity, DomainError>> {
    return ok(OWNER_IDENTITY);
  }
}
