import { LastLines } from "./last-lines.ts";

/** pino's level numbers, so the desktop log reads like the server's (`PinoLogger`). */
const LEVELS = { debug: 20, info: 30, warn: 40, error: 50 } as const;
type Level = keyof typeof LEVELS;
/** Longer lines (a minified stack, a runaway print) are cut: the log stays readable. */
const MAX_LINE_LENGTH = 8_192;
/** How many of the core's latest error lines the failure dialog shows. */
const ERROR_LINES = 12;
/**
 * Chromium's own diagnostics in a utility process (`[pid:MMDD/HHMMSS.micro:ERROR:file.cc:1] ...`,
 * such as a missing D-Bus): logged as warnings, never shown as the core's errors.
 */
const CHROMIUM_LINE = /^\[\d+:\d+\/\d+\.\d+:[A-Z]+:/;

export interface LogSink {
  write(line: string): void;
}

export type DesktopLogFields = Readonly<Record<string, unknown>>;

export interface DesktopLogOptions {
  readonly sink: LogSink;
  readonly now?: () => number;
  readonly pid?: number;
}

/**
 * The desktop app's structured log: one JSON object per line in pino's shape (`level`, `time`,
 * `pid`, `name`, `msg` and fields), as the server logs. The core already logs that way on stdout,
 * so its lines are kept as they are; anything else it prints (stderr: an uncaught exception, a
 * failed import, Node's own warnings) is wrapped in an entry. The core's latest error lines are
 * kept for the failure dialog. Like every fdash log, entries never hold file contents or secrets.
 */
export class DesktopLog {
  readonly #sink: LogSink;
  readonly #now: () => number;
  readonly #pid: number;
  readonly #coreErrors = new LastLines(ERROR_LINES);

  constructor(options: DesktopLogOptions) {
    this.#sink = options.sink;
    this.#now = options.now ?? Date.now;
    this.#pid = options.pid ?? process.pid;
  }

  info(message: string, fields?: DesktopLogFields): void {
    this.#entry("fdash-desktop", "info", message, fields);
  }

  warn(message: string, fields?: DesktopLogFields): void {
    this.#entry("fdash-desktop", "warn", message, fields);
  }

  error(message: string, fields?: DesktopLogFields): void {
    this.#entry("fdash-desktop", "error", message, fields);
  }

  /** One line the core process printed on `stream`. A native core logs on stderr: its stdout is the link. */
  coreLine(stream: "stdout" | "stderr", line: string): void {
    const text = line.length > MAX_LINE_LENGTH ? `${line.slice(0, MAX_LINE_LENGTH)}…` : line;
    const structured = parseEntry(text);
    if (structured !== undefined) {
      this.#sink.write(text);
      if (structured.level >= LEVELS.error) this.#coreErrors.add(structured.summary);
      return;
    }
    if (stream === "stdout") {
      this.#entry("fdash-core", "info", text, { stream });
    } else if (CHROMIUM_LINE.test(text)) {
      this.#entry("fdash-core", "warn", text, { stream, source: "chromium" });
    } else {
      this.#coreErrors.add(text);
      this.#entry("fdash-core", "error", text, { stream });
    }
  }

  /** The core's latest error lines (its stderr and its error entries), oldest first. */
  coreErrors(): readonly string[] {
    return this.#coreErrors.list();
  }

  /** A new core process starts: errors of the previous one no longer explain the next failure. */
  coreStarted(): void {
    this.#coreErrors.clear();
  }

  #entry(name: string, level: Level, message: string, fields: DesktopLogFields | undefined): void {
    this.#sink.write(
      JSON.stringify({
        level: LEVELS[level],
        time: this.#now(),
        pid: this.#pid,
        name,
        ...fields,
        msg: message,
      }),
    );
  }
}

/** A pino entry (`{"level":50,...,"msg":"..."}`) with its level and a one-line summary. */
function parseEntry(line: string): { readonly level: number; readonly summary: string } | undefined {
  if (!line.startsWith("{")) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null) return undefined;
  const { level, msg, error } = parsed as { level?: unknown; msg?: unknown; error?: unknown };
  if (typeof level !== "number") return undefined;
  const message = typeof msg === "string" ? msg : "";
  return { level, summary: typeof error === "string" ? `${message}: ${error}` : message };
}

/** An error as log fields: its message and stack (paths of the app's code, never user data). */
export function errorFields(error: unknown): DesktopLogFields {
  return error instanceof Error ? { error: error.message, stack: error.stack } : { error: String(error) };
}
