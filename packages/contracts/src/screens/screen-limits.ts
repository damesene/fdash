/**
 * The limits of described screens (ADR-0050). A description comes from plugin code, which may be broken or hostile, so
 * nobody who reads one works without a bound.
 */
export const SCREEN_LIMITS = {
  /** One update, and one set of messages, as JSON text in UTF-8. */
  updateBytes: 512 * 1024,
  messageBytes: 4 * 1024 * 1024,
  /** Elements of a whole screen. */
  elements: 2_000,
  /** Elements inside each other. */
  depth: 12,
  /** Children of one element, options of a select, items of cards, facts and snippets. */
  items: 1_000,
  /** Choices of a filter, which all show. */
  choices: 7,
  /** Rows of a table that are described at a time; the table itself may have {@link SCREEN_LIMITS.rowCount}. */
  rowsAtOnce: 400,
  rowCount: 1_000_000,
  columns: 24,
  /** Rows that one paste writes into. */
  pastedRows: 2_000,
  /** A label, a title, a cell. */
  label: 1_000,
  /** A key that the plugin gives: it may be a path. */
  key: 8_000,
  /** The value of a field, a long text. */
  text: 20_000,
} as const;
