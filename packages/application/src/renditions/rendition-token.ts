import type { UrlSigner } from "../ports/url-signer.ts";

/**
 * What a rendition token carries (ADR-0034): the file and its identity, the user it reads as, the
 * provider and its version, and the size bucket. No expiry and nothing random, so the same
 * rendition gets the same URL and the browser may cache it for long; it changes with the file, the
 * plugin and the signing key (each start).
 */
export interface RenditionTokenPayload {
  readonly v: "r1";
  /** The file, in text form. */
  readonly p: string;
  readonly u: string;
  readonly s: number;
  readonly m: number;
  readonly g: string;
  readonly n: string;
  readonly r: string;
  readonly e: number;
}

export function signRenditionToken(signer: UrlSigner, payload: Omit<RenditionTokenPayload, "v">): string {
  const full: RenditionTokenPayload = { v: "r1", ...payload };
  return signer.sign(JSON.stringify(full));
}

/** The payload of a token this server signed, or `undefined`. */
export function readRenditionToken(signer: UrlSigner, token: string): RenditionTokenPayload | undefined {
  const text = signer.verify(token);
  if (text === undefined) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null) return undefined;
  const record = value as Record<string, unknown>;
  const strings = ["p", "u", "g", "n", "r"].every((field) => typeof record[field] === "string");
  const numbers = ["s", "m", "e"].every((field) => typeof record[field] === "number");
  return record.v === "r1" && strings && numbers ? (record as unknown as RenditionTokenPayload) : undefined;
}
