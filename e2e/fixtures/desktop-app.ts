import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { FuseV1Options, getCurrentFuseWire } from "@electron/fuses";
import { _electron, type ElectronApplication, type Page } from "@playwright/test";

/** The roots of the desktop app's test: a folder of 10,000 files first (shown at start) and a work root. */
export const DESKTOP_ROOT = resolve(".test-tmp/e2e-desktop");
export const LISTING_ENTRIES = 10_000;

/** The `n`-th file of the large folder, named so the list sorts them in order. */
export const listingFile = (n: number): string => `file-${String(n).padStart(5, "0")}.txt`;

/**
 * A fresh tree and data folder: `big` (10,000 empty files), `work/docs/readme.txt` and an empty
 * `work/target`; the app's state folder (`<data>/core`) holds an `fdash.yaml` naming both roots,
 * so the app does not write its default (the home folder).
 */
export function prepareDesktopTree(): { readonly dataDir: string } {
  rmSync(DESKTOP_ROOT, { recursive: true, force: true });
  const big = join(DESKTOP_ROOT, "big");
  mkdirSync(big, { recursive: true });
  for (let n = 0; n < LISTING_ENTRIES; n += 1) writeFileSync(join(big, listingFile(n)), "");
  mkdirSync(join(DESKTOP_ROOT, "work", "docs"), { recursive: true });
  mkdirSync(join(DESKTOP_ROOT, "work", "target"), { recursive: true });
  writeFileSync(join(DESKTOP_ROOT, "work", "docs", "readme.txt"), "hello from the desktop app\n");
  const dataDir = join(DESKTOP_ROOT, "data");
  mkdirSync(join(dataDir, "core"), { recursive: true });
  writeFileSync(
    join(dataDir, "core", "fdash.yaml"),
    [
      "version: 1",
      "roots:",
      `  - { id: big, path: ${JSON.stringify(big)} }`,
      `  - { id: work, path: ${JSON.stringify(join(DESKTOP_ROOT, "work"))} }`,
      "",
    ].join("\n"),
  );
  return { dataDir };
}

/**
 * Starts the desktop app: the packaged executable `executable`, else the built app of the
 * repository (`pnpm build`) with the Electron of apps/desktop. `--no-sandbox`: the machine's
 * Chromium sandbox helper is not set up (spikes/electron/README.md); `--lang`: tests run in English
 * (docs/testing.md).
 */
export async function launchDesktopApp(
  dataDir: string,
  executable?: string,
): Promise<{ readonly app: ElectronApplication; readonly page: Page }> {
  const electron = createRequire(resolve("apps/desktop/package.json"))("electron") as string;
  const app = await _electron.launch({
    executablePath: executable ?? electron,
    args: [
      "--no-sandbox",
      "--lang=en-US",
      `--fdash-data-dir=${dataDir}`,
      ...(executable === undefined ? [resolve("apps/desktop")] : []),
    ],
  });
  return { app, page: await app.firstWindow() };
}

/** The packaged app the run tests (`FDASH_DESKTOP_EXECUTABLE`, read by the Playwright config). */
export function desktopExecutable(metadata: Readonly<Record<string, unknown>>): string | undefined {
  const value = metadata.desktopExecutable;
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** The `resources` folder of a packaged app that holds the Rust core; undefined for any other app. */
export function rustPackage(executable: string | undefined): string | undefined {
  if (executable === undefined) return undefined;
  const resources = resolve(dirname(executable), "resources");
  const manifest = readFileSync(join(resources, "core", "package.json"), "utf8");
  const { desktopCore } = JSON.parse(manifest) as { readonly desktopCore?: string };
  return desktopCore === "rust" ? resources : undefined;
}

/** Which of Electron's fuses that let its executable act as Node are off in `executable`. */
export async function nodeFusesOff(executable: string): Promise<string[]> {
  const wire = await getCurrentFuseWire(executable);
  const names = ["RunAsNode", "EnableNodeOptionsEnvironmentVariable"] as const;
  // The executable says it with the character `0`.
  return names.filter((name) => Number(wire[FuseV1Options[name]]) === 0x30);
}

/** The entries of the desktop log (`<data>/logs/fdash.log`), oldest first. */
export function desktopLog(dataDir: string): Record<string, unknown>[] {
  const lines = readFileSync(join(dataDir, "logs", "fdash.log"), "utf8")
    .trimEnd()
    .split("\n");
  return lines.map((line) => JSON.parse(line) as Record<string, unknown>);
}

/** The process ids of the cores the app has started, oldest first, as each logged it. */
export function corePids(dataDir: string): number[] {
  const starts = desktopLog(dataDir).filter(({ msg }) => msg === "fdash desktop core started");
  return starts.map(({ pid }) => Number(pid));
}
