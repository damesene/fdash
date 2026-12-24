import { type EntryName, entryNameToBytes } from "./entry-name.ts";

/**
 * Which names a root's file system can store (G45), a root capability. A name that breaks them is
 * found in a job's scan phase, before any byte is written, instead of failing one item into the
 * copy. Names are never changed silently: the user chooses to skip the item or to use the
 * {@link safeName} suggestion.
 */
export interface NameRules {
  /**
   * `posix`: only `/` is refused. `windows` (NTFS, FAT, SMB shares, a Linux mount of one): the
   * characters `< > : " / \ | ? *` and U+0001 to U+001F, the device names (`CON`, `PRN`, `AUX`,
   * `NUL`, `COM0` to `COM9`, `LPT0` to `LPT9` and their superscript forms `COM¹` to `LPT³`, also with
   * an extension; {@link isWindowsDeviceName}) and a trailing dot or space.
   */
  readonly charset: "posix" | "windows";
  /** The root stores only names whose bytes are valid UTF-8 (not names with escaped bytes). */
  readonly requiresUtf8: boolean;
  /** The longest name: in UTF-8 bytes on `posix`, in UTF-16 code units on `windows`. */
  readonly maxLength: number;
}

/** Why a root cannot store a name. */
export type NameProblem = "notUtf8" | "reservedCharacter" | "reservedName" | "trailingDotOrSpace" | "tooLong";

const WINDOWS_RESERVED_CHARACTERS = new Set(["<", ">", ":", '"', "/", "\\", "|", "?", "*"]);
/** Windows' reserved device names, with or without an extension (Microsoft's naming rules). */
const WINDOWS_DEVICE_NAME = /^(con|prn|aux|nul|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])(\.|$)/i;
const TRAILING_DOTS_OR_SPACES = /[. ]+$/;
const ESCAPED_BYTE = /(?<![\uD800-\uDBFF])[\uDC80-\uDCFF]/;
const ESCAPED_BYTES = /(?<![\uD800-\uDBFF])[\uDC80-\uDCFF]/g;
/** An extension kept when a long name is shortened: a dot and up to 16 more characters. */
const KEPT_EXTENSION = /\.[^.]{1,16}$/;
const REPLACEMENT = "_";

/**
 * Whether Windows reserves `name` for a device (`CON`, `nul.txt`, `COM0`, `LPT¹`, ...): the one rule
 * the job's name scan and the local file system adapter share (G45), so a name the scan passes is
 * never refused mid-copy.
 */
export function isWindowsDeviceName(name: string): boolean {
  return WINDOWS_DEVICE_NAME.test(name);
}

/** The first reason `rules` refuse `name`, or `undefined` when the root can store it. */
export function nameProblem(name: EntryName, rules: NameRules): NameProblem | undefined {
  if (rules.requiresUtf8 && ESCAPED_BYTE.test(name)) return "notUtf8";
  if (rules.charset === "posix" ? name.includes("/") : [...name].some(isWindowsReserved)) {
    return "reservedCharacter";
  }
  if (rules.charset === "windows" && isWindowsDeviceName(name)) return "reservedName";
  if (rules.charset === "windows" && TRAILING_DOTS_OR_SPACES.test(name)) return "trailingDotOrSpace";
  if (nameLength(name, rules) > rules.maxLength) return "tooLong";
  return undefined;
}

/**
 * A name close to `name` that `rules` accept, offered to the user (never applied without asking):
 * refused characters and escaped bytes become `_`, a device name gets a leading `_`, trailing dots
 * and spaces become `_`, and a long name is shortened before its extension. A name the rules
 * accept is returned as it is.
 */
export function safeName(name: EntryName, rules: NameRules): EntryName {
  if (nameProblem(name, rules) === undefined) return name;
  let text: string = name;
  if (rules.requiresUtf8) text = text.replace(ESCAPED_BYTES, REPLACEMENT);
  if (rules.charset === "posix") {
    text = text.replaceAll("/", REPLACEMENT);
  } else {
    text = [...text].map((character) => (isWindowsReserved(character) ? REPLACEMENT : character)).join("");
    text = text.replace(TRAILING_DOTS_OR_SPACES, (run) => REPLACEMENT.repeat(run.length));
    if (isWindowsDeviceName(text)) text = `${REPLACEMENT}${text}`;
  }
  const short = fit(text, rules);
  // Shortening may leave a device name (`CONSOLE.txt` cut to `CON.txt`).
  const isDevice = rules.charset === "windows" && isWindowsDeviceName(short);
  return (isDevice ? fit(`${REPLACEMENT}${short}`, rules) : short) as EntryName;
}

/** Shortens a name, without leaving an end or a whole name (`.`, `..`) that cannot be stored. */
function fit(name: string, rules: NameRules): string {
  const short = shorten(name, rules);
  if (short === "." || short === "..") return REPLACEMENT.repeat(short.length);
  return rules.charset === "windows"
    ? short.replace(TRAILING_DOTS_OR_SPACES, (run) => REPLACEMENT.repeat(run.length))
    : short;
}

/**
 * Cuts the stem until the name fits; never splits a character. A short extension is kept when the
 * first character of the stem fits with it. Where not even one character fits, `_` stands for it.
 */
function shorten(name: string, rules: NameRules): string {
  const fits = (text: string) => nameLength(text as EntryName, rules) <= rules.maxLength;
  if (fits(name)) return name;
  const extension = KEPT_EXTENSION.exec(name)?.[0] ?? "";
  const [first] = name.slice(0, name.length - extension.length);
  const suffix = first !== undefined && fits(`${first}${extension}`) ? extension : "";
  const stem = [...name.slice(0, name.length - suffix.length)];
  while (stem.length > 0 && !fits(`${stem.join("")}${suffix}`)) stem.pop();
  return stem.length > 0 ? `${stem.join("")}${suffix}` : REPLACEMENT;
}

/** A character Windows refuses in names: `< > : " / \\ | ? *` and the controls U+0001 to U+001F. */
function isWindowsReserved(character: string): boolean {
  const code = character.charCodeAt(0);
  return (code >= 0x01 && code <= 0x1f) || WINDOWS_RESERVED_CHARACTERS.has(character);
}

function nameLength(name: EntryName, rules: NameRules): number {
  return rules.charset === "posix" ? entryNameToBytes(name).length : name.length;
}
