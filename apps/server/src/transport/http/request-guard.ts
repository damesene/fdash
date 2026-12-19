import { CSRF_HEADER, CSRF_HEADER_VALUE } from "@fdash/contracts";
import { type DomainError, domainError } from "@fdash/domain";

export interface GuardRequest {
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
}

/**
 * CSRF protection for mutating requests (brief 12). The browser sends the proxy's session cookie
 * automatically, so a mutating request must carry `X-Fdash: 1` (a custom header forces a CORS
 * preflight for cross-site requests) and, when it has an `Origin`, that origin must match
 * `publicUrl` or, without one, the request's `Host`.
 *
 * Returns `undefined` when the request may proceed.
 */
export function checkMutatingRequest(
  request: GuardRequest,
  publicUrl: string | null,
): DomainError | undefined {
  if (header(request, CSRF_HEADER) !== CSRF_HEADER_VALUE) {
    return domainError("PERMISSION_DENIED", `Missing ${CSRF_HEADER} header`);
  }
  return checkOrigin(request, publicUrl);
}

/** Origin check alone, also used for WebSocket upgrades. */
export function checkOrigin(request: GuardRequest, publicUrl: string | null): DomainError | undefined {
  const origin = header(request, "origin");
  if (origin === undefined) {
    // Browsers always send Origin on cross-site requests; non-browser clients cannot ride on cookies.
    return undefined;
  }
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return domainError("PERMISSION_DENIED", "Malformed Origin header", { origin });
  }
  const expected = publicUrl === null ? header(request, "host") : new URL(publicUrl).host;
  if (expected === undefined || originHost !== expected) {
    return domainError("PERMISSION_DENIED", "Origin does not match this server", {
      origin,
      expected: expected ?? null,
      hint: publicUrl === null ? "Set server.publicUrl (FDASH_PUBLIC_URL) if a proxy rewrites Host" : null,
    });
  }
  return undefined;
}

function header(request: GuardRequest, name: string): string | undefined {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
}
