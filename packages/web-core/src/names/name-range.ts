/**
 * What the inline rename editor selects (owner decision 2026-12-22, Total Commander style): the
 * first F2 selects the base name without the extension, a further F2 toggles between the whole name
 * and the base name. Offsets are UTF-16 code units, as a text field counts them.
 */

/** A selected part of a text: `start` inclusive, `end` exclusive. */
export interface TextRange {
  readonly start: number;
  readonly end: number;
}

/**
 * The base name of `text`: everything before its last dot (`report.final.pdf` gives
 * `report.final`). A folder, a name without a dot and a name whose only dot is its first character
 * (`.bashrc`) have no extension: the whole name.
 */
export function baseNameRange(text: string, folder: boolean): TextRange {
  const dot = text.lastIndexOf(".");
  return folder || dot <= 0 ? wholeRange(text) : { start: 0, end: dot };
}

/** The whole text. */
export function wholeRange(text: string): TextRange {
  return { start: 0, end: text.length };
}

/** What a further F2 selects: the base name when the whole name is selected, else the whole name. */
export function toggledNameRange(text: string, folder: boolean, current: TextRange): TextRange {
  const whole = wholeRange(text);
  return current.start === whole.start && current.end === whole.end ? baseNameRange(text, folder) : whole;
}
