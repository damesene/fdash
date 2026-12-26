import type { SettingsCategoryId } from "./setting-category.ts";

/** Something the search of the settings can find, in the words of the app's language. */
export interface SettingsSearchEntry {
  readonly id: string;
  readonly category: SettingsCategoryId;
  readonly label: string;
  /** What else it is found by: its explanation, choices, section, plugin. */
  readonly texts: readonly string[];
}

export interface SettingsSearchHit {
  readonly id: string;
  readonly category: SettingsCategoryId;
  /** The part of the label that matches, in UTF-16 units; absent when only another text does. */
  readonly found?: { readonly start: number; readonly end: number };
}

interface Folded {
  readonly text: string;
  /** Where each unit of `text` starts in the original, and at last the original's length. */
  readonly starts: readonly number[];
}

/** The text without accents and case, as people type into a search. */
function fold(text: string, locale: string): Folded {
  let folded = "";
  const starts: number[] = [];
  let at = 0;
  for (const letter of text) {
    const plain = letter.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase(locale);
    for (let unit = 0; unit < plain.length; unit += 1) starts.push(at);
    folded += plain;
    at += letter.length;
  }
  starts.push(at);
  return { text: folded, starts };
}

/**
 * The entries in which every word of the query occurs somewhere, in the order given. The first place of the whole
 * query in the label is marked, else of the first of its words that is there. An empty query finds nothing.
 */
export function searchSettings(
  entries: readonly SettingsSearchEntry[],
  query: string,
  locale: string,
): readonly SettingsSearchHit[] {
  const wanted = fold(query, locale).text.trim().replace(/\s+/gu, " ");
  if (wanted === "") return [];
  const words = wanted.split(" ");
  return entries.flatMap(({ id, category, label, texts }) => {
    const name = fold(label, locale);
    const all = [name.text, ...texts.map((text) => fold(text, locale).text)];
    if (!words.every((word) => all.some((text) => text.includes(word)))) return [];
    const mark = [wanted, ...words].find((part) => name.text.includes(part));
    if (mark === undefined) return [{ id, category }];
    const from = name.text.indexOf(mark);
    const start = name.starts[from] ?? 0;
    // The end is where the unit after the match starts, past marks that follow its last letter.
    const end = name.starts[from + mark.length] ?? label.length;
    return [{ id, category, found: { start, end } }];
  });
}
