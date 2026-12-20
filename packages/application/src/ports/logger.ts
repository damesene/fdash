/** Structured fields. Never put file contents or secrets here. */
export type LogFields = Readonly<Record<string, unknown>>;

/** Structured logger. Use `jobId` and `pluginId` fields where they apply. */
export interface Logger {
  debug(message: string, fields?: LogFields): void;
  info(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
  error(message: string, fields?: LogFields): void;
  /** A logger that adds `fields` to every entry. */
  child(fields: LogFields): Logger;
}
