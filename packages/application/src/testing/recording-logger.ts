import type { LogFields, Logger } from "../ports/logger.ts";

export interface LogRecord {
  readonly level: "debug" | "info" | "warn" | "error";
  readonly message: string;
  readonly fields: LogFields;
}

/** Keeps every entry in memory so tests can assert on logging. Children share the same records. */
export class RecordingLogger implements Logger {
  readonly records: LogRecord[];
  readonly #bound: LogFields;

  constructor(records: LogRecord[] = [], bound: LogFields = {}) {
    this.records = records;
    this.#bound = bound;
  }

  debug(message: string, fields?: LogFields): void {
    this.#push("debug", message, fields);
  }

  info(message: string, fields?: LogFields): void {
    this.#push("info", message, fields);
  }

  warn(message: string, fields?: LogFields): void {
    this.#push("warn", message, fields);
  }

  error(message: string, fields?: LogFields): void {
    this.#push("error", message, fields);
  }

  child(fields: LogFields): Logger {
    return new RecordingLogger(this.records, { ...this.#bound, ...fields });
  }

  #push(level: LogRecord["level"], message: string, fields?: LogFields): void {
    this.records.push({ level, message, fields: { ...this.#bound, ...fields } });
  }
}
