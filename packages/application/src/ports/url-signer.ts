/**
 * Signs and checks short texts carried in capability URLs (brief 8.7 `file.url`, C-33): the token
 * itself says what it grants, so nothing is stored per URL. The key never leaves the server
 * process; a token from another key (another start, another server) does not verify.
 */
export interface UrlSigner {
  /** A URL-safe token (`[A-Za-z0-9_-]` and one `.`) carrying `payload`. */
  sign(payload: string): string;
  /** The payload of a token this signer made, or `undefined` for anything else. */
  verify(token: string): string | undefined;
}
