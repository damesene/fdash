import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { UrlSigner } from "@fdash-app/application";

/**
 * Signs capability URLs with HMAC-SHA256 under a random key made at start (C-33): tokens are
 * `<payload>.<signature>` in base64url, so nothing is stored per URL, and every token dies with the
 * process that made it (a restart ends all file links, which last at most an hour anyway).
 */
export class HmacUrlSigner implements UrlSigner {
  readonly #key: Buffer;

  constructor(key: Buffer = randomBytes(32)) {
    this.#key = key;
  }

  sign(payload: string): string {
    const body = Buffer.from(payload, "utf8").toString("base64url");
    return `${body}.${this.#mac(body).toString("base64url")}`;
  }

  verify(token: string): string | undefined {
    const parts = token.split(".");
    const [body, signature] = parts;
    if (parts.length !== 2 || body === undefined || signature === undefined) return undefined;
    const given = Buffer.from(signature, "base64url");
    const expected = this.#mac(body);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return undefined;
    return Buffer.from(body, "base64url").toString("utf8");
  }

  #mac(body: string): Buffer {
    return createHmac("sha256", this.#key).update(body).digest();
  }
}
