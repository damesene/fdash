import type { UrlSigner } from "../ports/url-signer.ts";

/** How long a rendition token is valid at most (owner decision 2026-12-23; contracts say the same). */
export const RENDITION_TOKEN_LIFE_MS = 24 * 60 * 60 * 1000;
/**
 * Tokens made within one step of the clock share their expiry, so the same rendition keeps the same
 * URL (and the browser's cached copy) for that long; a token thus lives 18 to 24 hours.
 */
export const RENDITION_TOKEN_STEP_MS = 6 * 60 * 60 * 1000;

/** The expiry of a token made at `now`: the end of its step plus 18 hours, at most 24 hours ahead. */
function renditionTokenExpiry(now: number): number {
  return Math.floor(now / RENDITION_TOKEN_STEP_MS) * RENDITION_TOKEN_STEP_MS + RENDITION_TOKEN_LIFE_MS;
}

/**
 * What a rendition token carries (ADR-0034): the file and its identity, the user it reads as, the
 * provider and its version, the size bucket and its expiry (`x`, ms since the epoch, ADR-0034
 * amendment 2026-12-23). Nothing random, so the same rendition gets the same URL within a step of
 * {@link RENDITION_TOKEN_STEP_MS} and the browser may cache it until the token expires; it changes
 * with the file, the plugin, the step and the signing key (daily and at each start).
 */
export interface RenditionTokenPayload {
  readonly v: "r2";
  /** The file, in text form. */
  readonly p: string;
  readonly u: string;
  readonly s: number;
  readonly m: number;
  readonly g: string;
  readonly n: string;
  readonly r: string;
  readonly e: number;
  /** When the token stops being valid, in ms since the epoch. */
  readonly x: number;
}

/** A token for `payload`, valid until {@link renditionTokenExpiry} of `now`. */
export function signRenditionToken(
  signer: UrlSigner,
  payload: Omit<RenditionTokenPayload, "v" | "x">,
  now: number,
): string {
  const full: RenditionTokenPayload = { v: "r2", ...payload, x: renditionTokenExpiry(now) };
  return signer.sign(JSON.stringify(full));
}

/** The payload of a token this server signed and that has not expired at `now`, or `undefined`. */
export function readRenditionToken(
  signer: UrlSigner,
  token: string,
  now: number,
): RenditionTokenPayload | undefined {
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
  const numbers = ["s", "m", "e", "x"].every((field) => typeof record[field] === "number");
  if (record.v !== "r2" || !strings || !numbers || (record.x as number) <= now) return undefined;
  return record as unknown as RenditionTokenPayload;
}
