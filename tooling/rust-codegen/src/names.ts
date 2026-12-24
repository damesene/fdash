/** Names in Rust's style from TypeScript's. */

const RESERVED = new Set(
  "as async await box break const continue crate do dyn else enum extern false final fn for if impl in let loop match mod move mut override pub ref return self static struct super trait true try type unsafe use virtual where while yield".split(
    " ",
  ),
);

function words(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter((word) => word !== "");
}

/** `job.updated` to `JobUpdated`. */
export function typeName(name: string): string {
  const text = words(name)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join("");
  if (!/^[A-Z]/.test(text)) throw new Error(`No Rust type name for ${JSON.stringify(name)}`);
  return text;
}

/** `maxConcurrentPerRoot` to `max_concurrent_per_root`, a keyword to a raw identifier. */
export function fieldName(name: string): string {
  // The rest of an asset's path (`PluginAssetParams`).
  if (name === "*") return "rest";
  const text = words(name).join("_").toLowerCase();
  return RESERVED.has(text) ? `r#${text}` : text;
}

export function constantName(name: string): string {
  return words(name).join("_").toUpperCase();
}

/** A text as a Rust string literal. */
export function rustString(text: string): string {
  const plain = !Array.from(text).some(isControl);
  if (plain && text.includes('"') && !text.includes('"#')) return `r#"${text}"#`;
  if (plain && text.includes("\\") && !text.includes('"')) return `r"${text}"`;
  const escaped = Array.from(text.replace(/[\\"]/g, "\\$&"), (char) =>
    isControl(char) ? `\\u{${(char.codePointAt(0) ?? 0).toString(16)}}` : char,
  );
  return `"${escaped.join("")}"`;
}

const isControl = (char: string): boolean => char < " ";

/** A whole number as a literal, its digits in groups of three. */
export function rustInteger(value: number): string {
  return String(value).replace(/\B(?=(\d{3})+$)/g, "_");
}

/** A number as an `f64` literal. */
export function rustFloat(value: number): string {
  const text = String(value);
  return /[.e]/.test(text) ? text : `${rustInteger(value)}.0`;
}
