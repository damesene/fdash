import { connect, type FrameFile, type FramePage } from "@fdash-app/plugin-sdk/web";
import { CHUNK_BYTES, TextDecoding, totalOf } from "./text-decoding.ts";

/**
 * The text viewer's page (brief 8.7): reads the file fdash opened it on through a capability URL,
 * one range at a time as the reader scrolls, and shows it as text. fdash's keys (Escape, F3) and
 * theme reach it through the SDK.
 */

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`The page has no #${id}`);
  return found as T;
}

const scroller = element<HTMLElement>("scroller");
const text = element<HTMLPreElement>("text");
const status = element<HTMLParagraphElement>("status");
const notice = element<HTMLParagraphElement>("notice");
const more = element<HTMLDivElement>("more");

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

class FileReader {
  readonly #page: FramePage;
  readonly #file: FrameFile;
  readonly #decoding = new TextDecoding();
  #url: string | undefined;
  #next = 0;
  #total: number | undefined;
  #done = false;
  #busy = false;

  constructor(page: FramePage, file: FrameFile) {
    this.#page = page;
    this.#file = file;
  }

  get done(): boolean {
    return this.#done;
  }

  /** Reads and shows the next part, unless one is on its way or the file ended. */
  async readMore(): Promise<void> {
    if (this.#busy || this.#done) return;
    this.#busy = true;
    try {
      const response = await this.#fetchRange(this.#next);
      if (response.status === 416) {
        this.#show(new Uint8Array(), true);
        return;
      }
      if (!response.ok) throw new Error(`The file could not be read (HTTP ${String(response.status)})`);
      const part = new Uint8Array(await response.arrayBuffer());
      // A server without ranges sends the whole file at once.
      const whole = response.status === 200;
      this.#total = whole ? part.length : (totalOf(response.headers.get("content-range")) ?? this.#total);
      this.#next += part.length;
      const last = whole || part.length === 0 || (this.#total !== undefined && this.#next >= this.#total);
      this.#show(part, last);
    } catch (error) {
      this.#done = true;
      notice.textContent = error instanceof Error ? error.message : String(error);
      notice.hidden = false;
    } finally {
      this.#busy = false;
    }
  }

  async #fetchRange(start: number): Promise<Response> {
    const end = start + CHUNK_BYTES - 1;
    for (let attempt = 0; ; attempt += 1) {
      this.#url ??= (await this.#page.fileUrl(this.#file.path)).url;
      const response = await fetch(this.#url, {
        headers: { Range: `bytes=${String(start)}-${String(end)}` },
        credentials: "omit",
      });
      // The URL expired (it lives an hour): ask fdash for a new one, once.
      if (response.status !== 403 || attempt > 0) return response;
      this.#url = undefined;
    }
  }

  #show(part: Uint8Array, last: boolean): void {
    const decoded = this.#decoding.push(part, last);
    if (decoded.reset) text.textContent = decoded.text;
    else text.append(decoded.text);
    this.#done = last;
    more.hidden = last;
    const read = this.#total === undefined ? size(this.#next) : `${size(this.#next)} of ${size(this.#total)}`;
    status.textContent = last
      ? `${size(this.#next)} · ${decoded.encoding === "utf-8" ? "UTF-8" : "Windows-1252"}`
      : `${read} read · ${decoded.encoding === "utf-8" ? "UTF-8" : "Windows-1252"}`;
    if (decoded.binary) {
      notice.textContent = "This looks like a binary file: shown as text, control characters as symbols.";
      notice.hidden = false;
    } else if (decoded.encoding === "windows-1252") {
      notice.textContent = "This file is not valid UTF-8: shown as Windows-1252.";
      notice.hidden = false;
    }
  }
}

async function start(): Promise<void> {
  const page = await connect(window);
  document.documentElement.lang = page.locale;
  const file = page.file;
  if (file === undefined) {
    status.textContent = "No file to show.";
    return;
  }
  scroller.setAttribute("aria-label", file.displayName);
  const reader = new FileReader(page, file);
  page.onFocus(() => scroller.focus());
  scroller.focus();
  await reader.readMore();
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
