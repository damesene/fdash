/**
 * The client's half of the name filter (owner decision 2026-12-21, brief 11.6 "Type to filter"):
 * whether a row's display name matches the query, for listings the client holds completely. The
 * server has the same rule in the domain (`matchesNameFilter`, `GET /fs/list?filter=`); domain and
 * web-core cannot share code, so both are checked against the same vectors
 * (`name-filter.vectors.ts`, kept identical by `tooling/architecture/src/name-filter-vectors.test.ts`).
 *
 * - Case and diacritics are ignored: each character is decomposed (NFD), combining marks are
 *   dropped and the rest is lower-cased, so "cesky" finds "Česky".
 * - A query without white space matches any substring of the name ("old" finds "FoLdEr").
 * - A query with white space is split into terms; each term must match at the start of a word of
 *   the name, in order, and words may be skipped ("m f" finds "MyFolder", "my-folder", "my big
 *   folder", never "fm").
 * - Words start after any character that is not a letter, digit or combining mark, at a change
 *   from a lower-case letter to an upper-case one ("myFolder"), at the last capital of a run of
 *   capitals followed by a lower-case letter ("XMLHttp" is "XML" and "Http") and where letters and
 *   digits meet ("file2", "2files").
 */

type CharClass = "upper" | "lower" | "digit" | "other";

const MARK = /\p{M}/u;
/** Names of printable ASCII only take the fast path, which gives the same result without Unicode work. */
const ASCII = /^[\x20-\x7e]*$/;

function classOf(char: string): CharClass {
  if (/\p{Lu}/u.test(char)) return "upper";
  if (/\p{L}/u.test(char)) return "lower";
  if (/\p{N}/u.test(char)) return "digit";
  return "other";
}

/** {@link classOf} of an ASCII character code: the Unicode classes restricted to ASCII. */
function asciiClassOf(code: number): CharClass {
  if (code >= 65 && code <= 90) return "upper";
  if (code >= 97 && code <= 122) return "lower";
  if (code >= 48 && code <= 57) return "digit";
  return "other";
}

/** One character folded: decomposed, without combining marks, lower case. */
function foldChar(char: string): string {
  return char.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function foldText(text: string): string {
  return ASCII.test(text) ? text.toLowerCase() : [...text].map(foldChar).join("");
}

function startsWord(previous: CharClass, current: CharClass, next: CharClass): boolean {
  if (current === "other") return false;
  if (previous === "other") return true;
  if ((previous === "digit") !== (current === "digit")) return true;
  if (current !== "upper") return false;
  return previous === "lower" || (previous === "upper" && next === "lower");
}

/** The folded name and the offsets in it where words start, ascending. */
function foldName(name: string): { readonly text: string; readonly starts: readonly number[] } {
  if (ASCII.test(name)) return foldAsciiName(name);
  const chars = [...name];
  // Classes of the characters that are not combining marks: a mark belongs to its base letter.
  const bases = chars.map((char, index) => ({ char, index })).filter(({ char }) => !MARK.test(char));
  const isStart = new Set<number>();
  bases.forEach(({ char, index }, position) => {
    const previous = position === 0 ? "other" : classOf(bases[position - 1]?.char ?? "");
    const next = classOf(bases[position + 1]?.char ?? "");
    if (startsWord(previous, classOf(char), next)) isStart.add(index);
  });
  let text = "";
  const starts: number[] = [];
  chars.forEach((char, index) => {
    if (isStart.has(index)) starts.push(text.length);
    text += foldChar(char);
  });
  return { text, starts };
}

/** {@link foldName} of an ASCII name: one character per code unit, no marks, folding is lower case. */
function foldAsciiName(name: string): { readonly text: string; readonly starts: readonly number[] } {
  const starts: number[] = [];
  let previous: CharClass = "other";
  let current = name.length > 0 ? asciiClassOf(name.charCodeAt(0)) : "other";
  for (let index = 0; index < name.length; index += 1) {
    const next = index + 1 < name.length ? asciiClassOf(name.charCodeAt(index + 1)) : "other";
    if (startsWord(previous, current, next)) starts.push(index);
    previous = current;
    current = next;
  }
  return { text: name.toLowerCase(), starts };
}

/**
 * The filter for a query, prepared once for many names: `undefined` when the query is empty or
 * blank (every name matches).
 */
export function nameFilter(query: string): ((name: string) => boolean) | undefined {
  const terms = query
    .split(/\s+/u)
    .filter((term) => term !== "")
    .map(foldText);
  if (terms.length === 0) return undefined;
  if (!/\s/u.test(query)) {
    const needle = terms.join("");
    // A substring needs the folded text only, which for an ASCII name is its lower case.
    return (name) => (ASCII.test(name) ? name.toLowerCase() : foldName(name).text).includes(needle);
  }
  return (name) => {
    const folded = foldName(name);
    let from = 0;
    for (const term of terms) {
      const start = folded.starts.find((offset) => offset >= from && folded.text.startsWith(term, offset));
      if (start === undefined) return false;
      from = start + term.length;
    }
    return true;
  };
}

/** Whether a display name matches a filter query; an empty or blank query matches every name. */
export function matchesNameFilter(name: string, query: string): boolean {
  return nameFilter(query)?.(name) ?? true;
}
