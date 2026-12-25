import {
  contentRangeTotal,
  type FileAccess,
  fileAccess,
  openViewer,
  pageElement,
  type ViewerChrome,
  viewerChrome,
} from "@fdash-app/plugin-sdk/web";
import { CHUNK_BYTES, TextDecoding } from "./text-decoding.ts";
import { type PlaceReader, TextPlace } from "./text-place.ts";

/**
 * The text viewer's page (brief 8.7): reads the file fdash opened it on through a capability URL,
 * one range at a time as the reader scrolls, and shows it as text. fdash's keys (Escape, F3) and
 * theme reach it through the SDK, as does the page shell (header, status, note, Retry, focus).
 */

const element = <T extends HTMLElement>(id: string) => pageElement<T>(document, id);
const scroller = element<HTMLElement>("scroller");
const text = element<HTMLPreElement>("text");
const more = element<HTMLDivElement>("more");
const chrome = viewerChrome({
  status: element<HTMLParagraphElement>("status"),
  notice: element<HTMLParagraphElement>("notice"),
  retry: element<HTMLButtonElement>("retry"),
});

/**
 * How long one part may take to arrive: a read that outlives the server (a restart, a dropped
 * connection) fails and offers Retry rather than "Reading…" forever (m6-plan item 16).
 */
const PART_TIMEOUT_MS = 30_000;

const sizeFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

function size(bytes: number): string {
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${sizeFormat.format(value)} ${units[unit] ?? "B"}`;
}

class FileReader implements PlaceReader {
  readonly #access: FileAccess;
  readonly #chrome: ViewerChrome;
  readonly #decoding = new TextDecoding();
  #next = 0;
  #total: number | undefined;
  #done = false;
  /** The part on its way: who asks meanwhile waits for the same one. */
  #reading: Promise<void> | undefined;
  /** A read failed: nothing more is read until Retry. */
  #failed = false;
  /** What the status line says after the last part shown. */
  #status = "";

  constructor(access: FileAccess, chrome: ViewerChrome) {
    this.#access = access;
    this.#chrome = chrome;
  }

  get done(): boolean {
    return this.#done;
  }

  get failed(): boolean {
    return this.#failed;
  }

  get stopped(): boolean {
    return this.#done || this.#failed;
  }

  /** Reads and shows the next part, unless the file ended or a read failed. */
  async readMore(): Promise<void> {
    if (this.stopped) return;
    this.#reading ??= this.#readPart().finally(() => {
      this.#reading = undefined;
    });
    await this.#reading;
  }

  async #readPart(): Promise<void> {
    try {
      const response = await this.#fetchRange(this.#next);
      if (response.status === 416) {
        this.#show(new Uint8Array(), true);
        return;
      }
      if (!response.ok) throw new Error(`HTTP ${String(response.status)}`);
      const part = new Uint8Array(await response.arrayBuffer());
      // A server without ranges sends the whole file at once.
      const whole = response.status === 200;
      this.#total = whole
        ? part.length
        : (contentRangeTotal(response.headers.get("content-range")) ?? this.#total);
      this.#next += part.length;
      const last = whole || part.length === 0 || (this.#total !== undefined && this.#next >= this.#total);
      this.#show(part, last);
    } catch (error) {
      this.#fail(error);
    }
  }

  /** Says why the read failed and offers Retry, which reads the part again with a new URL. */
  #fail(error: unknown): void {
    this.#failed = true;
    const reason = error instanceof Error ? error.message : String(error);
    this.#chrome.fail(`The file could not be read: ${reason}`, {
      retry: true,
      status: this.#next === 0 ? "Not read" : this.#status,
    });
  }

  /** Reads again after a failure (the server is back, the connection too) with a new URL. */
  async retry(): Promise<void> {
    if (!this.#failed) return;
    this.#failed = false;
    this.#access.forget();
    await this.readMore();
  }

  /** One part; the SDK's `fileAccess` renews an expired URL (the same rule on every page). */
  #fetchRange(start: number): Promise<Response> {
    const end = start + CHUNK_BYTES - 1;
    return this.#access.fetch((url) =>
      fetch(url, {
        headers: { Range: `bytes=${String(start)}-${String(end)}` },
        credentials: "omit",
        signal: AbortSignal.timeout(PART_TIMEOUT_MS),
      }),
    );
  }

  #show(part: Uint8Array, last: boolean): void {
    const decoded = this.#decoding.push(part, last);
    if (decoded.reset) text.textContent = decoded.text;
    else text.append(decoded.text);
    this.#done = last;
    more.hidden = last;
    const read = this.#total === undefined ? size(this.#next) : `${size(this.#next)} of ${size(this.#total)}`;
    const encoding = decoded.encoding === "utf-8" ? "UTF-8" : "Windows-1252";
    this.#status = last ? `${size(this.#next)} · ${encoding}` : `${read} read · ${encoding}`;
    this.#chrome.status(this.#status);
    if (decoded.binary) {
      this.#chrome.note("This looks like a binary file: shown as text, control characters as symbols.");
    } else if (decoded.encoding === "windows-1252") {
      this.#chrome.note("This file is not valid UTF-8: shown as Windows-1252.");
    }
  }
}

async function start(): Promise<void> {
  const opened = await openViewer(window, { region: scroller, chrome, noFile: "No file to show." });
  if (opened === undefined) return;
  const reader = new FileReader(fileAccess(opened.page, opened.file.path), chrome);
  const place = new TextPlace(scroller, text, opened.page);
  chrome.onRetry(() => void reader.retry().then(() => place.restore(reader)));
  await reader.readMore();
  await place.restore(reader);
  // The next part is read when the end of the text comes into view.
  const observer = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) {
      void reader.readMore().then(() => {
        if (reader.done) observer.disconnect();
      });
    }
  });
  observer.observe(more);
}

void start();
