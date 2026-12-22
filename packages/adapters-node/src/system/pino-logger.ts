import type { LogFields, Logger } from "@fdash-app/application";
import { type Logger as Pino, pino } from "pino";

export type LogLevel = "trace" | "debug" | "info" | "warn" | "error" | "fatal";

/** Structured JSON logging to stdout. */
export class PinoLogger implements Logger {
  readonly #pino: Pino;

  constructor(pinoInstance: Pino) {
    this.#pino = pinoInstance;
  }

  static create(options: { readonly level: LogLevel; readonly name?: string }): PinoLogger {
    return new PinoLogger(pino({ level: options.level, name: options.name ?? "fdash" }));
  }

  debug(message: string, fields?: LogFields): void {
    this.#pino.debug(fields ?? {}, message);
  }

  info(message: string, fields?: LogFields): void {
    this.#pino.info(fields ?? {}, message);
  }

  warn(message: string, fields?: LogFields): void {
    this.#pino.warn(fields ?? {}, message);
  }

  error(message: string, fields?: LogFields): void {
    this.#pino.error(fields ?? {}, message);
  }

  child(fields: LogFields): Logger {
    return new PinoLogger(this.#pino.child(fields));
  }
}
