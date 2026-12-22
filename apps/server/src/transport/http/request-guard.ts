import { CSRF_HEADER, CSRF_HEADER_VALUE } from "@fdash-app/contracts";
import { type DomainError, domainError } from "@fdash-app/domain";

export interface GuardRequest {
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
}

/**
 * CSRF protection for mutating requests (brief 12). The browser sends the proxy's session cookie
 * automatically, so a mutating request must carry `X-Fdash: 1` (a custom header forces a CORS
 * preflight for cross-site requests) and, when it has an `Origin`, that origin must match
 * the origin of `publicUrl` or, without one, the request's `Host`.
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
  let originUrl: URL;
  try {
    originUrl = new URL(origin);
  } catch {
    return domainError("PERMISSION_DENIED", "Malformed Origin header", { origin });
  }
  // With publicUrl the full origin (scheme, host, port) must match. Without it only the host can be
  // compared: behind a TLS-terminating proxy the server does not know the browser's scheme.
  const matches =
    publicUrl === null
      ? originUrl.host === header(request, "host")
      : originUrl.origin === new URL(publicUrl).origin;
  if (!matches) {
    const expected = publicUrl === null ? (header(request, "host") ?? null) : new URL(publicUrl).origin;
    return domainError("PERMISSION_DENIED", "Origin does not match this server", {
      origin,
      expected,
      hint: publicUrl === null ? "Set server.publicUrl (FDASH_PUBLIC_URL) if a proxy rewrites Host" : null,
    });
  }
  return undefined;
}

function header(request: GuardRequest, name: string): string | undefined {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
}
