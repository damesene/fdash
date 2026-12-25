import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { FdashApp } from "../pages/fdash-app.ts";
import {
  DESKTOP_ROOT,
  desktopExecutable,
  desktopLog,
  launchDesktopApp,
  prepareDesktopTree,
} from "./desktop-app.ts";

/** The folder the desktop app opens, `/work`. */
export const DESKTOP_WORK = join(DESKTOP_ROOT, "work");

/** Starts the desktop app on a fresh tree, with the listing of `/work` shown. */
export async function launchOnWork() {
  const { dataDir } = prepareDesktopTree();
  const executable = desktopExecutable(test.info().config.metadata);
  const { app: electron, page } = await launchDesktopApp(dataDir, executable);
  const app = new FdashApp(page);
  await expect(app.left.row("big")).toBeVisible({ timeout: 30_000 });
  return { dataDir, electron, page, app };
}

/** The core's own entries: a line that is none, such as a warning of a library, the app logs under another name. */
export function expectNoCoreErrors(dataDir: string): void {
  const errors = desktopLog(dataDir).flatMap(({ name, level, msg }) =>
    name === "fdash" && Number(level) >= 50 ? [msg] : [],
  );
  expect(errors).toEqual([]);
}
