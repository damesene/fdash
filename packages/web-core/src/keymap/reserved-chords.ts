/**
 * Chords the browser keeps for itself in a normal tab (brief 11.4): they close, open or switch
 * tabs and windows or leave full screen before a page sees them, so a binding on them would never
 * run. The keyboard shortcuts page refuses them (owner decision 2026-12-20). Canonical form.
 */
export const RESERVED_CHORDS: readonly string[] = [
  "Ctrl+N",
  "Ctrl+Shift+N",
  "Ctrl+T",
  "Ctrl+Shift+T",
  "Ctrl+W",
  "Ctrl+Shift+W",
  "Ctrl+F4",
  "Ctrl+Tab",
  "Ctrl+Shift+Tab",
  "Ctrl+PageUp",
  "Ctrl+PageDown",
  "Ctrl+Shift+Q",
  "Alt+F4",
  "F11",
  "Meta+N",
  "Shift+Meta+N",
  "Meta+T",
  "Shift+Meta+T",
  "Meta+W",
  "Shift+Meta+W",
  "Meta+Q",
  "Meta+H",
  "Meta+M",
  "Meta+Tab",
];

const RESERVED = new Set(RESERVED_CHORDS);

/** Whether the browser keeps `chord` (canonical form) and never hands it to the page. */
export function isReservedChord(chord: string): boolean {
  return RESERVED.has(chord);
}
