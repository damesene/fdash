import { connect, type FrameFile } from "@fdash-app/plugin-sdk/web";
import { WordCounter } from "./word-counter.ts";

/** Bytes of the text shown below the counts; the counts cover the whole file. */
const PREVIEW_BYTES = 64 * 1024;

const element = (id: string) => {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`#${id} is missing`);
  return found;
};
const summary = element("summary");
const preview = element("preview");

/**
 * The viewer page (manifest `viewers`): fdash shows it in a sandboxed iframe and talks to it only
 * through `connect` (theme, the file to show, keys fdash owns). The file's content comes from a
 * short-lived capability URL, read here as a stream.
 */
const page = await connect(window);
page.onFile((file) => void show(file));
if (page.file !== undefined) void show(page.file);

async function show(file: FrameFile): Promise<void> {
  summary.textContent = `Counting ${file.displayName}…`;
  preview.textContent = "";
  try {
    const { url } = await page.fileUrl(file.path);
    const response = await fetch(url);
    if (response.body === null) throw new Error(`HTTP ${response.status}`);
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
    summary.textContent = `${file.displayName}: ${lines} lines, ${words} words, ${bytes} bytes`;
    const decoder = new TextDecoder();
    preview.textContent = head.map((chunk) => decoder.decode(chunk, { stream: true })).join("");
  } catch (error) {
    summary.textContent = `Cannot read ${file.displayName}: ${error instanceof Error ? error.message : String(error)}`;
  }
}
