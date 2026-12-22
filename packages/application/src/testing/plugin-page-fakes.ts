import { type DomainError, domainError, err, ok, type Result } from "@fdash-app/domain";
import type { PluginAsset, PluginAssetReader } from "../ports/plugin-asset-reader.ts";
import type { UrlSigner } from "../ports/url-signer.ts";
import { decodeUtf8, encodeUtf8 } from "./utf8.ts";

/** Plugin page files by `<location>/<file>`, for tests. */
export class InMemoryPluginAssetReader implements PluginAssetReader {
  readonly #files = new Map<string, Uint8Array>();

  /** Adds `<location>/<file>` with `text` as its content. */
  seed(location: string, file: string, text: string): this {
    this.#files.set(`${location}/${file}`, encodeUtf8(text));
    return this;
  }

  async read(location: string, file: readonly string[]): Promise<Result<PluginAsset, DomainError>> {
    const bytes = this.#files.get(`${location}/${file.join("/")}`);
    if (bytes === undefined) return err(domainError("NOT_FOUND", "No such plugin file"));
    async function* data(): AsyncGenerator<Uint8Array> {
      yield bytes as Uint8Array;
    }
    return ok({ size: bytes.length, mtimeMs: 0, data: data() });
  }
}

/**
 * A signer for tests: the payload's UTF-8 bytes in hex, then a fixed mark. Tokens from another
 * `FakeUrlSigner` with a different `key` do not verify.
 */
export class FakeUrlSigner implements UrlSigner {
  readonly #key: string;

  constructor(key = "test") {
    this.#key = key;
  }

  sign(payload: string): string {
    return `${toHex(payload)}.${this.#key}`;
  }

  verify(token: string): string | undefined {
    const [body, mark, ...rest] = token.split(".");
    if (body === undefined || mark !== this.#key || rest.length > 0) return undefined;
    return fromHex(body);
  }
}

function toHex(text: string): string {
  return [...encodeUtf8(text)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function fromHex(text: string): string | undefined {
  if (!/^(?:[0-9a-f]{2})*$/.test(text)) return undefined;
  const bytes = new Uint8Array(text.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(text.slice(index * 2, index * 2 + 2), 16);
  }
  return decodeUtf8(bytes);
}
