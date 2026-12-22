/** The part of Web Crypto a frame token needs. */
interface CryptoLike {
  readonly getRandomValues?: (array: Uint8Array<ArrayBuffer>) => unknown;
}

const TOKEN_BYTES = 16;

/**
 * A fresh secret for one plugin page's channel (frame protocol 2, M5-7): 128 random bits as hex.
 * Unlike `randomUuid` it has no `Math.random` fallback, because the token must be unguessable: a
 * page the frame navigated to must not be able to make it up. `getRandomValues` exists in every
 * current browser, also outside a secure context.
 */
export function frameToken(source: CryptoLike | undefined = webCrypto()): string {
  if (typeof source?.getRandomValues !== "function") {
    throw new Error("Plugin pages need Web Crypto (crypto.getRandomValues)");
  }
  const bytes = new Uint8Array(TOKEN_BYTES);
  source.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function webCrypto(): CryptoLike | undefined {
  const scope: { readonly crypto?: CryptoLike } = globalThis;
  return scope.crypto;
}
