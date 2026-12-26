import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type APIRequestContext, expect } from "@playwright/test";
import { COMPUTER, WORK_ROOT } from "./run-folders.ts";

export { WORK_ROOT };

/** Gives the work root its known contents: `src/a.txt`, `src/b.txt`, `src/c.txt` and `dst/c.txt`. */
export function resetWorkRoot(): void {
  for (const name of readdirSync(WORK_ROOT)) rmSync(join(WORK_ROOT, name), { recursive: true, force: true });
  mkdirSync(join(WORK_ROOT, "src"));
  mkdirSync(join(WORK_ROOT, "dst"));
  writeFileSync(join(WORK_ROOT, "src", "a.txt"), "A");
  writeFileSync(join(WORK_ROOT, "src", "b.txt"), "B");
  writeFileSync(join(WORK_ROOT, "src", "c.txt"), "C");
  writeFileSync(join(WORK_ROOT, "dst", "c.txt"), "old C");
}

/** Creates `src/<name>` whose name is raw bytes (for names that are not valid UTF-8). */
export function writeRawName(folder: string, name: readonly number[], content: string): void {
  writeFileSync(Buffer.concat([Buffer.from(`${join(WORK_ROOT, folder)}/`), Buffer.from(name)]), content);
}

/** The names in a folder of the work root as raw bytes, in hex (`626164ff2e747874`). */
export function rawNames(folder: string): string[] {
  return readdirSync(join(WORK_ROOT, folder), { encoding: "buffer" })
    .map((name) => name.toString("hex"))
    .sort();
}

/** Changes the stored settings over the API, as another device would: for every device, or for phones only. */
export async function patchSettings(
  request: APIRequestContext,
  patch: Record<string, unknown>,
  set?: "phone",
): Promise<void> {
  const current = await request.get("/api/v1/me/settings");
  const response = await request.patch(`/api/v1/me/settings${set === undefined ? "" : `?set=${set}`}`, {
    headers: { "x-fdash": "1", "if-match": current.headers().etag ?? "" },
    data: patch,
  });
  if (response.status() !== 200) throw new Error(`Settings not changed: ${response.status()}`);
}

/** The settings every test starts with: the core's defaults, without a home folder (`null` removes it). */
const DEFAULT_SETTINGS = {
  homeFolder: null,
  theme: "system",
  dateFormat: "locale",
  sizeFormat: "binary",
  keymap: {},
  defaultConflictPolicy: "ask",
  newTabLocation: "home",
  defaultViewMode: "details",
  defaultSort: { key: "name", dir: "asc" },
  showHidden: false,
  actionBar: { browsing: [], selection: [] },
  defaultViewers: {},
  layout: "auto",
  input: "auto",
  density: "compact",
  mouseSelection: "totalCommander",
  rightButton: "marks",
  newTabStart: "currentFolder",
  touchDrop: "ask",
};

/** `null` for each of them, which puts it back. */
const cleared = (values: object) => Object.fromEntries(Object.keys(values).map((key) => [key, null]));

/** Puts the stored settings back to the defaults and empties what phones have of their own. */
export async function resetSettings(request: APIRequestContext): Promise<void> {
  const { settings, sets } = (await (await request.get("/api/v1/me/settings")).json()) as {
    settings: { modules: object };
    sets: { phone: { modules?: object } };
  };
  await patchSettings(request, { ...DEFAULT_SETTINGS, modules: cleared(settings.modules) });
  const { modules, ...own } = sets.phone;
  if (modules === undefined && Object.keys(own).length === 0) return;
  await patchSettings(request, { ...cleared(own), modules: cleared(modules ?? {}) }, "phone");
}

/** The settings as the core has them: those of every device, and what phones have of their own. */
export async function storedSettings(
  request: APIRequestContext,
): Promise<{ readonly settings: unknown; readonly sets: unknown }> {
  const { settings, sets } = (await (await request.get("/api/v1/me/settings")).json()) as {
    settings: unknown;
    sets: unknown;
  };
  return { settings, sets };
}

/** Removes every job (clipboard drafts included) through the API, cancelling those still running. */
export async function clearJobs(request: APIRequestContext): Promise<void> {
  const headers = { "x-fdash": "1" };
  const { jobs } = (await (await request.get("/api/v1/jobs")).json()) as {
    jobs: { id: string; status: string }[];
  };
  for (const job of jobs) {
    if (["queued", "running", "waitingInput"].includes(job.status)) {
      await request.post(`/api/v1/jobs/${job.id}/cancel`, { headers });
    }
  }
  // Cancelled jobs end in their workers first; removed once ended, until none is left.
  await expect
    .poll(
      async () => {
        const left = (await (await request.get("/api/v1/jobs")).json()) as {
          jobs: { id: string; status: string }[];
        };
        for (const job of left.jobs) await request.delete(`/api/v1/jobs/${job.id}`, { headers });
        return left.jobs.length;
      },
      { message: "Jobs of earlier tests could not be removed" },
    )
    .toBe(0);
}

/** Creates `count` files `file-001.txt`, ... in `folder` of the work root (a list that scrolls). */
export function writeManyFiles(folder: string, count: number): void {
  mkdirSync(join(WORK_ROOT, folder), { recursive: true });
  for (let index = 1; index <= count; index += 1)
    writeFileSync(join(WORK_ROOT, folder, `file-${String(index).padStart(3, "0")}.txt`), String(index));
}

/** A file name of 200 characters (`long-name.txt` padded), for layouts that must not widen. */
export const LONG_FILE_NAME = `${"very-long-file-name-".repeat(10).slice(0, 196)}.txt`;

/** The deep folder of {@link writeLongNames} as text, e.g. for the path bar. */
export const DEEP_PATH = `/work/${["a-rather-long-folder-name-for-the-breadcrumbs", "second-level", "third-level-with-a-long-name", "fourth", "fifth-level-folder"].join("/")}`;

/**
 * Creates a folder with a 200-character file name, and a deep path of long folder names whose
 * breadcrumbs are wider than any window.
 */
export function writeLongNames(): void {
  const deep = DEEP_PATH.slice("/work/".length).split("/");
  mkdirSync(join(WORK_ROOT, ...deep), { recursive: true });
  writeFileSync(join(WORK_ROOT, ...deep, LONG_FILE_NAME), "long");
  writeFileSync(join(WORK_ROOT, ...deep, "short.txt"), "short");
}

/** Creates the folder `path` (with its parents) in the work root, e.g. `src/deep/dst`. */
export function makeWorkFolder(path: string): void {
  mkdirSync(join(WORK_ROOT, path), { recursive: true });
}

/** Writes a file of `bytes` bytes on "the user's computer" and returns its absolute path. */
export function writeComputerFile(name: string, bytes: number): string {
  mkdirSync(COMPUTER, { recursive: true });
  const path = join(COMPUTER, name);
  writeFileSync(path, Buffer.alloc(bytes, 120));
  return path;
}

/** The names in a folder of the work root, sorted, temporary upload files (`.fdash-upload-*`) too. */
export function workNames(folder: string): string[] {
  return readdirSync(join(WORK_ROOT, folder)).sort();
}

/** `work/screens` with a file whose menu offers the sample screens; `name`: another one, for those of a copy. */
export function writeScreensFile(name = "sample.screens"): void {
  mkdirSync(join(WORK_ROOT, "screens"), { recursive: true });
  writeFileSync(join(WORK_ROOT, "screens", name), "");
}

/** How many lines `writeHugeText` writes, and how many bytes each has. */
export const HUGE_LINES = 150_000;
export const HUGE_LINE_BYTES = 27;

/** A line of `huge.txt`: it says its own number. */
export const hugeLine = (line: number) => `Line ${String(line).padStart(6, "0")} of a huge file`;

/** Writes a file of `work/texts` anew, or adds to its end as a program does that writes a log. */
export function writeText(name: string, content: string, how: "anew" | "append" = "anew"): void {
  writeFileSync(join(WORK_ROOT, "texts", name), content, { flag: how === "append" ? "a" : "w" });
}

/** `work/texts/wide.txt`: numbered lines as in `huge.txt`, each followed by 60 words (9 MB). */
export function writeWideText(): void {
  writeViewerFiles();
  const words = " and words that need more than one row".repeat(8);
  const lines = Array.from({ length: 30_000 }, (_, index) => `${hugeLine(index + 1)}${words}\n`);
  writeFileSync(join(WORK_ROOT, "texts", "wide.txt"), lines.join(""));
}

/** `work/texts/huge.txt`, too large for the text viewer to load all of it (4 MB of numbered lines). */
export function writeHugeText(): void {
  writeViewerFiles();
  const lines = Array.from({ length: HUGE_LINES }, (_, index) => `${hugeLine(index + 1)}\n`);
  writeFileSync(join(WORK_ROOT, "texts", "huge.txt"), lines.join(""));
}

/**
 * Files for the viewers in `work/texts`: plain UTF-8, a large file read in parts (580 kB of numbered
 * lines), text that is not UTF-8, a binary file and a log two viewers open.
 */
export function writeViewerFiles(): void {
  const folder = join(WORK_ROOT, "texts");
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder);
  writeFileSync(join(folder, "hello.txt"), "Hello from fdash\nčeština, 日本語\n");
  const lines = Array.from(
    { length: 20_000 },
    (_, index) => `Line ${String(index + 1).padStart(5, "0")} of the large file`,
  );
  writeFileSync(join(folder, "large.txt"), `${lines.join("\n")}\n`);
  // Windows line ends, and two of three lines empty.
  const spaced = Array.from({ length: 2_000 }, (_, index) => `Paragraph ${String(index + 1)}\r\n\r\n\r\n`);
  writeFileSync(join(folder, "spaced.txt"), spaced.join(""));
  writeFileSync(join(folder, "latin1.txt"), Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x20, 0x80, 0x0a]));
  writeFileSync(join(folder, "binary.txt"), Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x00, 0x01, 0x02, 0xff]));
  writeFileSync(join(folder, "app.log"), "2026-12-21 started\n2026-12-21 ready\n");
  // No viewer opens it: tap or Enter asks "Open with…", which offers Download.
  writeFileSync(join(folder, "data.bin"), Buffer.from([0, 1, 2, 3]));
}

/** Enables every plugin a test disabled (Settings, Plugins), so each test starts with all enabled. */
export async function enablePlugins(request: APIRequestContext): Promise<void> {
  const plugins = (await (await request.get("/api/v1/plugins")).json()) as {
    plugins: { id: string; status: string }[];
  };
  for (const plugin of plugins.plugins.filter((each) => each.status === "disabled")) {
    const response = await request.post(`/api/v1/plugins/${plugin.id}/enable`, {
      headers: { "x-fdash": "1" },
    });
    if (response.status() !== 200) throw new Error(`Plugin ${plugin.id} not enabled: ${response.status()}`);
  }
}
