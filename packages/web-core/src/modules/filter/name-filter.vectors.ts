/**
 * The name filter's specification as test vectors: `[display name, query, matches]`. The same file
 * exists in `packages/domain/src` (the server's rule) and in
 * `packages/web-core/src/modules/filter` (the client's); `tooling/architecture/src/name-filter-vectors.test.ts`
 * keeps the two identical, so both sides filter alike without sharing code.
 */
export const NAME_FILTER_VECTORS: readonly (readonly [string, string, boolean])[] = [
  // A query without spaces: any substring, case and diacritics ignored.
  ["FoLdEr", "old", true],
  ["Folder", "OLD", true],
  ["Folder", "olf", false],
  ["Česky", "cesky", true],
  ["Cesky", "česky", true],
  ["C\u030Cesky", "česky", true],
  ["Žluťoučký kůň.txt", "kun", true],
  ["Ægir", "æ", true],
  ["MyFolder", "myf", true],
  ["my-folder", "my-f", true],
  ["b\\xFF.t", "ff", true],
  ["", "a", false],
  // Empty and blank queries match everything.
  ["anything", "", true],
  ["anything", "   ", true],
  // With spaces: each term at the start of a word, in order, words may be skipped.
  ["MyFolder", "m f", true],
  ["my-folder", "m f", true],
  ["my folder", "m f", true],
  ["my_folder", "m f", true],
  ["my.folder", "m f", true],
  ["my big folder", "m f", true],
  ["My Folder", "my fold", true],
  ["MyFolder", "my folder", true],
  ["MyFolder", "m  f", true],
  ["MyFolder", "m ", true],
  ["fm", "m f", false],
  ["folder my", "m f", false],
  ["MyFolder", "y f", false],
  ["my-folder", "y f", false],
  ["Mf", "m f", false],
  ["můj-Fólder", "muj f", true],
  ["C\u030Ceska\u0301-slozka", "c s", true],
  // camelCase, runs of capitals and letters meeting digits.
  ["mY", "m y", true],
  ["iPhone", "i p", true],
  ["camelCaseName", "c c n", true],
  ["camelCaseName", "case n", true],
  ["XMLHttpRequest", "x h r", true],
  ["XMLHttpRequest", "xml req", true],
  ["XMLHttpRequest", "m h", false],
  ["file2.txt", "f 2", true],
  ["file2.txt", "f t", true],
  ["2files", "2 f", true],
  ["report-2026", "r 2026", true],
  ["report2026", "r 26", false],
  ["v1.2", "v 1 2", true],
];
