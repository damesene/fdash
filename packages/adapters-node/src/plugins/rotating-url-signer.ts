import { randomBytes } from "node:crypto";
import type { Clock, UrlSigner } from "@fdash-app/application";
import { HmacUrlSigner } from "./hmac-url-signer.ts";

/** How often the signing key changes (owner decision 2026-12-23): daily. */
export const URL_KEY_ROTATION_MS = 24 * 60 * 60 * 1000;

export interface RotatingUrlSignerOptions {
  readonly clock: Clock;
  /** Length of one key's period; {@link URL_KEY_ROTATION_MS} by default. */
  readonly periodMs?: number;
  /** A new random key (tests pass a deterministic one). */
  readonly newKey?: () => Buffer;
}

/**
 * HMAC-SHA256 URL signing whose key rotates (ADR-0034 amendment 2026-12-23): a new random key for
 * every period of the clock (a day), held in memory only, so a restart still ends every link.
 * Tokens are signed with the current period's key and verified with it or the previous period's,
 * so a token made just before a rotation lives its whole life (rendition tokens expire within 24
 * hours, file links within an hour); older keys are forgotten, and with them every token they
 * signed.
 */
export class RotatingUrlSigner implements UrlSigner {
  readonly #clock: Clock;
  readonly #periodMs: number;
  readonly #newKey: () => Buffer;
  /** Signers by period number: at most the current and the previous one. */
  readonly #signers = new Map<number, HmacUrlSigner>();

  constructor(options: RotatingUrlSignerOptions) {
    this.#clock = options.clock;
    this.#periodMs = options.periodMs ?? URL_KEY_ROTATION_MS;
    this.#newKey = options.newKey ?? (() => randomBytes(32));
  }

  sign(payload: string): string {
    return this.#signer(this.#period()).sign(payload);
  }

  verify(token: string): string | undefined {
    const period = this.#period();
    return this.#signer(period).verify(token) ?? this.#signers.get(period - 1)?.verify(token);
  }

  #period(): number {
    const period = Math.floor(this.#clock.now() / this.#periodMs);
    for (const known of [...this.#signers.keys()]) {
      if (known < period - 1) this.#signers.delete(known);
    }
    return period;
  }

  #signer(period: number): HmacUrlSigner {
    let signer = this.#signers.get(period);
    if (signer === undefined) {
      signer = new HmacUrlSigner(this.#newKey());
      this.#signers.set(period, signer);
    }
    return signer;
  }
}
