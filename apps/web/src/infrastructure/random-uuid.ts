import { formatUuidV4, UUID_V4_BYTES } from "@fdash-app/web-core";

/** The parts of Web Crypto a random id needs; either may be missing. */
interface CryptoLike {
  readonly randomUUID?: () => string;
  readonly getRandomValues?: (array: Uint8Array<ArrayBuffer>) => unknown;
}

/**
 * The web app's only source of random ids (version 4 UUIDs); everything else calls it through
 * `Platform.newId` or takes it as a default, and ESLint forbids `randomUUID` anywhere else.
 * The fallback chain:
 * 1. `crypto.randomUUID`, which exists only in a secure context (HTTPS or localhost);
 * 2. `crypto.getRandomValues`, which exists in insecure contexts too (plain HTTP on the LAN),
 *    formatted by web-core `formatUuidV4`;
 * 3. `Math.random` bytes when there is no Web Crypto at all (no current browser). This is not
 *    cryptographic, which is acceptable because the ids are idempotency keys, tab set ids and share
 *    cache keys: they must be unique, never secret or unguessable.
 */
export function randomUuid(source: CryptoLike | undefined = webCrypto()): string {
  if (typeof source?.randomUUID === "function") return source.randomUUID();
  const bytes = new Uint8Array(UUID_V4_BYTES);
  if (typeof source?.getRandomValues === "function") {
    source.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index++) bytes[index] = Math.floor(Math.random() * 256);
  }
  return formatUuidV4(bytes);
}

function webCrypto(): CryptoLike | undefined {
  // `globalThis.crypto` is missing in very old environments, so read it without assuming it.
  const scope: { readonly crypto?: CryptoLike } = globalThis;
  return scope.crypto;
}
