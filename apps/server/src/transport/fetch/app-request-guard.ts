import { CSRF_HEADER, CSRF_HEADER_VALUE } from "@fdash-app/contracts";
import { type DomainError, domainError } from "@fdash-app/domain";

/**
 * The CSRF and Origin rule of a mutating request over the fetch transport (brief 12), like the HTTP
 * server's `checkMutatingRequest`: the custom header must be present (it forces a CORS preflight
 * nobody answers), and an `Origin` must be the app's own. A plugin page's opaque origin (`null`)
 * is refused. The origin is compared as text: a custom scheme's URL has no serialisable origin.
 */
export function checkAppRequest(headers: Headers, appOrigin: string): DomainError | undefined {
  if (headers.get(CSRF_HEADER) !== CSRF_HEADER_VALUE) {
    return domainError("PERMISSION_DENIED", `Missing ${CSRF_HEADER} header`);
  }
  const origin = headers.get("origin");
  if (origin !== null && origin !== appOrigin) {
    return domainError("PERMISSION_DENIED", "Origin does not match this app", {
      origin,
      expected: appOrigin,
    });
  }
  return undefined;
}
