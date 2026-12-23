import {
  type FrameFile,
  type FramePage,
  fileAccess,
  openViewer,
  pageElement,
  viewerChrome,
} from "@fdash-app/plugin-sdk/web";
import { WordCounter } from "./word-counter.ts";

/** Bytes of the text shown below the counts; the counts cover the whole file. */
const PREVIEW_BYTES = 64 * 1024;

/** How long the read may take: a read that outlives the server fails and offers Retry. */
const READ_TIMEOUT_MS = 60_000;

const element = <T extends HTMLElement>(id: string) => pageElement<T>(document, id);
const preview = element<HTMLPreElement>("preview");
const chrome = viewerChrome({
  status: element<HTMLParagraphElement>("status"),
  notice: element<HTMLParagraphElement>("notice"),
  retry: element<HTMLButtonElement>("retry"),
});

/**
 * The viewer page (manifest `viewers`): fdash shows it in a sandboxed iframe and talks to it only
 * through the SDK (theme, the file to show, keys fdash owns). The page shell (header, status,
 * note, Retry, focus) is the SDK's, as in fdash's own viewers. The file's content comes from a
 * short-lived capability URL, which `fileAccess` renews when it expired, read here as a stream.
 */
const opened = await openViewer(window, {
  region: element("content"),
  chrome,
  noFile: "No file to count.",
});
if (opened !== undefined) {
  const { page } = opened;
  let shown = opened.file;
  chrome.onRetry(() => void show(page, shown));
  page.onFile((file) => {
    shown = file;
    void show(page, file);
  });
  void show(page, shown);
}

async function show(page: FramePage, file: FrameFile): Promise<void> {
  chrome.status(`Counting ${file.displayName}…`);
  preview.textContent = "";
  try {
    const response = await fileAccess(page, file.path).fetch((url) =>
      fetch(url, { credentials: "omit", signal: AbortSignal.timeout(READ_TIMEOUT_MS) }),
    );
    if (!response.ok || response.body === null) throw new Error(`HTTP ${response.status}`);
    const counter = new WordCounter();
    const head: Uint8Array[] = [];
    let headBytes = 0;
    for await (const chunk of response.body) {
      counter.add(chunk);
      if (headBytes < PREVIEW_BYTES) {
        head.push(chunk.subarray(0, PREVIEW_BYTES - headBytes));
        headBytes += chunk.length;
      }
    }
    const { lines, words, bytes } = counter.counts();
    chrome.status(`${file.displayName}: ${lines} lines, ${words} words, ${bytes} bytes`);
    const decoder = new TextDecoder();
    preview.textContent = head.map((chunk) => decoder.decode(chunk, { stream: true })).join("");
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    chrome.fail(`Cannot read ${file.displayName}: ${reason}`, { retry: true, status: "Not read" });
  }
}
