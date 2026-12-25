/**
 * The context keys a when clause can read (ADR-0025), with their type. The web UI computes their
 * values (`whenContext` in web-core); the core checks a manifest's clauses against the names (an
 * unknown key is a warning, never an error, so a newer plugin keeps loading). Append only.
 *
 * "Targets" are what a file command acts on: the marked entries, else the entry under the cursor
 * (never the parent row, never a root in the roots overview).
 */
export const WHEN_CONTEXT_KEYS = {
  /** Number of marked entries in the active tab. */
  selectionCount: "number",
  /** Number of targets. */
  targetCount: "number",
  /** Distinct kinds of the targets: `file`, `directory`, `symlink`, `other`. */
  targetKinds: "list",
  /** The brief's name for `targetKinds`. */
  selectionKinds: "list",
  /** There are targets and every one is a file. */
  allFiles: "boolean",
  /** There are targets and every one is a folder. */
  allFolders: "boolean",
  /**
   * Distinct extensions of the targets, lower case with the dot and only the last part
   * (`archive.tar.gz` is `.gz`); `""` for a target without one, folders always included.
   * `targetExtensions in ['.zip']`: every target is a `.zip` file.
   */
  targetExtensions: "list",
  /** The brief's name for `targetExtensions`. */
  fileExtensions: "list",
  /** The active tab lists entries (a folder or the roots overview), not a file or a page. */
  hasListing: "boolean",
  /** The active tab lists a folder (not the roots overview). */
  inFolder: "boolean",
  /** The folder shown is inside a mounted archive (read-only in v1). */
  inMount: "boolean",
  /** The root of the folder shown is writable (also when the folder is inside an archive in it). */
  rootWritable: "boolean",
  /** Files can be written into the folder shown: a writable root, not inside an archive. */
  folderWritable: "boolean",
  /** The active tab's view: hidden entries shown, sort key and direction, view mode, locked. */
  showHidden: "boolean",
  sortKey: "string",
  sortDescending: "boolean",
  viewMode: "string",
  tabLocked: "boolean",
  /** The active tab has marked entries (phone selection mode). */
  selectionMode: "boolean",
  /** `dual` or `single`. */
  layout: "string",
  /** `fine` or `coarse`; `pointer` is the brief's name for it. */
  input: "string",
  pointer: "string",
  /** Where the core runs: `server` (web) or `desktop` (brief 18). */
  host: "string",
  /** Platform capabilities (brief 18): false on the web. */
  canOpenWithSystem: "boolean",
  canRevealInOs: "boolean",
  canDragOut: "boolean",
  canUseSystemTrash: "boolean",
} as const;

export type WhenContextKey = keyof typeof WHEN_CONTEXT_KEYS;

export function isWhenContextKey(name: string): name is WhenContextKey {
  return Object.hasOwn(WHEN_CONTEXT_KEYS, name);
}
