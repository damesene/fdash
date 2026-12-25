/**
 * Embedded icon buttons (owner decision 2026-12-21): an icon button inside a larger element (a
 * tab's X, a job tile's Start, Retry or X) is the ui-kit `EmbeddedButton`, which owns the target's
 * geometry, so changing it touches one file. Two things are violations elsewhere:
 *
 * - drawing an X icon (`dismiss`, `discard`, `remove`: all lucide's X) outside the allowed files;
 * - placing an `::after` (`after:inset`, `after:left-`, `after:right-`, `after:top-`,
 *   `after:bottom-`, `after:translate-`) or sizing one by a target token (`--fd-hit-area`,
 *   `--fd-embedded-hit`): a hand-rolled hit-area overlay, outside the files that define them.
 */

/** The files that define targets: the primitive and the hit area every `Button` has. */
export const HIT_AREA_FILES: readonly string[] = [
  "packages/ui-kit/src/embedded-button.tsx",
  "packages/ui-kit/src/hit-area.ts",
];

/** Files that draw an X of another kind, each with why it is no `EmbeddedButton`. */
export const OTHER_X_BUTTONS: Readonly<Record<string, string>> = {
  "packages/ui-kit/src/status-line.tsx":
    "the status line's own button, as tall as the line, beside its message; it covers no text",
  "packages/ui-kit/src/keycap.tsx":
    "a keycap is shorter than a finger: clipped to it, the X's target would be too small on touch",
  "apps/web/src/ui/action-bar-dialog.tsx":
    "a plugin command's Remove at the end of its row in the action bar settings, a button of its own beside the name",
  "packages/ui-kit/src/viewer-frame.tsx":
    "the Close of a plugin page in a tab, a full-size button in its own header beside the title; it covers no text",
};

const X_ICON = /<Icon\s+name="(?:dismiss|discard|remove)"/g;
/**
 * Placing an `::after` (a hit-area overlay is one), or sizing one by a target token. Sizing an
 * `::after` otherwise is fine (an invisible bold copy of a tab's name).
 */
const HIT_AREA_GEOMETRY =
  /\bafter:(?:-?(?:inset|left|right|top|bottom|translate-[xy])-|[wh]-[^\s"]*(?:hit-area|embedded-hit))/g;

function at(source: string, index: number | undefined): number {
  return source.slice(0, index).split("\n").length;
}

/** `file:line: ...` for each X icon or hit-area geometry outside the files allowed to have them. */
export function embeddedButtonViolations(fileName: string, source: string): string[] {
  if (HIT_AREA_FILES.includes(fileName)) return [];
  const icons =
    fileName in OTHER_X_BUTTONS
      ? []
      : [...source.matchAll(X_ICON)].map(
          (match) => `${fileName}:${at(source, match.index)}: an X icon outside EmbeddedButton`,
        );
  const geometry = [...source.matchAll(HIT_AREA_GEOMETRY)].map(
    (match) =>
      `${fileName}:${at(source, match.index)}: a hand-rolled hit area (${match[0]}) outside EmbeddedButton`,
  );
  return [...icons, ...geometry];
}

/**
 * Hosts whose embedded buttons may be tab stops (`focusable`), each with why (m6-accessibility
 * item 1). Elsewhere an embedded button stays out of the tab order: its host is reached otherwise.
 */
export const FOCUSABLE_EMBEDDED_HOSTS: Readonly<Record<string, string>> = {
  "packages/ui-kit/src/job-tile.tsx":
    "a jobs list row is a focusable stop of the list's roving composite; its glyphs follow it in the tab order",
};

const FOCUSABLE_EMBEDDED = /<EmbeddedButton\b[^>]*?\bfocusable\b/gs;

/** `file:line: ...` for each embedded button made a tab stop outside the allowed hosts. */
export function focusableEmbeddedViolations(fileName: string, source: string): string[] {
  if (fileName in FOCUSABLE_EMBEDDED_HOSTS) return [];
  return [...source.matchAll(FOCUSABLE_EMBEDDED)].map(
    (match) => `${fileName}:${at(source, match.index)}: a focusable EmbeddedButton outside a roving row`,
  );
}
