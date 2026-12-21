/**
 * Tokens of the WIT subset the plugin runtime interface uses (ADR-0023). Anything else, such as
 * block comments or feature gates (`@since`, `@unstable`), is an error: the generator accepts only
 * what it knows how to map.
 */

type TokenKind = "ident" | "punct" | "version" | "doc" | "end";

export interface Token {
  readonly kind: TokenKind;
  readonly text: string;
  /** For identifiers: whether it was written with `%` (a keyword used as a name). */
  readonly escaped: boolean;
  readonly line: number;
}

export class WitError extends Error {
  override readonly name = "WitError";
}

const PUNCT = ["->", "{", "}", "(", ")", "<", ">", ",", ";", ":", ".", "=", "@", "/", "_"] as const;
const IDENT = /^[a-z][a-z0-9]*(-[a-z][a-z0-9]*)*/;
const VERSION = /^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?/;

export function lexWit(source: string, file: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  let line = 1;
  const fail = (message: string): never => {
    throw new WitError(`${file}:${line}: ${message}`);
  };
  while (index < source.length) {
    const rest = source.slice(index);
    const char = rest[0] ?? "";
    if (char === "\n") {
      line += 1;
      index += 1;
    } else if (char === " " || char === "\t" || char === "\r") {
      index += 1;
    } else if (/^@[a-z]/.test(rest)) {
      fail("feature gates are outside the conventions (ADR-0023); a new version is a new package version");
    } else if (rest.startsWith("/*")) {
      fail("block comments are not supported; use // or ///");
    } else if (rest.startsWith("//")) {
      const end = rest.indexOf("\n");
      const text = end === -1 ? rest : rest.slice(0, end);
      if (text.startsWith("///")) {
        tokens.push({ kind: "doc", text: text.slice(3).replace(/^ /, ""), escaped: false, line });
      }
      index += text.length;
    } else if (tokens.at(-1)?.text === "@" && VERSION.test(rest)) {
      const text = VERSION.exec(rest)?.[0] ?? "";
      tokens.push({ kind: "version", text, escaped: false, line });
      index += text.length;
    } else if (char === "%" || IDENT.test(rest)) {
      const escaped = char === "%";
      const text = IDENT.exec(escaped ? rest.slice(1) : rest)?.[0];
      if (text === undefined) fail(`invalid identifier after %`);
      tokens.push({ kind: "ident", text: text ?? "", escaped, line });
      index += (text ?? "").length + (escaped ? 1 : 0);
    } else {
      const punct = PUNCT.find((candidate) => rest.startsWith(candidate));
      if (punct === undefined) fail(`unexpected character ${JSON.stringify(char)}`);
      tokens.push({ kind: "punct", text: punct ?? "", escaped: false, line });
      index += (punct ?? "").length;
    }
  }
  tokens.push({ kind: "end", text: "", escaped: false, line });
  return tokens;
}
