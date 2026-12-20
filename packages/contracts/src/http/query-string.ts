/**
 * Query strings of the API (G42). Values are the text forms of paths and other strings, encoded
 * with `encodeURIComponent` and decoded strictly on the server:
 * - `+` is a plus sign, never a space (form encoding is not used);
 * - a percent escape that does not decode to valid UTF-8 (`%FF`) is an error, never U+FFFD, so a
 *   wrongly encoded path is refused instead of naming a different file;
 * - a key that appears twice is an error.
 * Bytes that are not UTF-8 travel inside the path text form as `%XX`, which `encodeURIComponent`
 * turns into `%25XX`: two layers, each decoded once.
 */
export function encodeQuery(params: Readonly<Record<string, string | undefined>>): string {
  const parts = Object.entries(params)
    .filter((entry): entry is [string, string] => entry[1] !== undefined)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`);
  return parts.length === 0 ? "" : `?${parts.join("&")}`;
}

/** Strict inverse of {@link encodeQuery} (without the `?`); `undefined` when the string is invalid. */
export function decodeQuery(query: string): Record<string, string> | undefined {
  const result = new Map<string, string>();
  if (query === "") return {};
  for (const part of query.split("&")) {
    if (part === "") continue;
    const index = part.indexOf("=");
    const rawKey = index === -1 ? part : part.slice(0, index);
    const rawValue = index === -1 ? "" : part.slice(index + 1);
    let key: string;
    let value: string;
    try {
      key = decodeURIComponent(rawKey);
      value = decodeURIComponent(rawValue);
    } catch {
      return undefined;
    }
    if (result.has(key)) return undefined;
    result.set(key, value);
  }
  return Object.fromEntries(result);
}
