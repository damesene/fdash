import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { VfsPathDto } from "@fdash-app/contracts";
import { type APIRequestContext, expect, type Page } from "@playwright/test";
import { writeMediaFiles } from "../fixtures/media-files.ts";
import { WORK_ROOT } from "../fixtures/work-root.ts";
import { FdashApp } from "../pages/fdash-app.ts";
import { PageApi } from "../pages/page-api.ts";

/** The page of the test plugin `e2e-api`, opened on `/work/media/shown.api`. */
export interface Opened {
  readonly page: Page;
  readonly app: FdashApp;
  readonly api: PageApi;
  readonly request: APIRequestContext;
}

/** What shows that one part of the page API works. */
export interface PageCase {
  /** Where the page is. */
  readonly slot: "viewer" | "tab";
  run(opened: Opened): Promise<void>;
}

const FILE_MENU = "File actions";
export const at = (...segments: string[]): VfsPathDto => ({ rootId: "work", segments });
export const SHOWN = at("media", "shown.api");

export async function openPage(
  page: Page,
  request: APIRequestContext,
  slot: PageCase["slot"],
): Promise<Opened> {
  writeMediaFiles();
  // No text: a text file opens in the viewers of texts, whatever its extension.
  writeFileSync(join(WORK_ROOT, "media", "shown.api"), Buffer.from([0, 1, 2, 3, 4]));
  writeFileSync(join(WORK_ROOT, "media", "other.api"), "other");
  const app = new FdashApp(page);
  const api = new PageApi(page);
  await app.open();
  await app.left.goTo("/work/media");
  await app.left.cursorTo("shown.api");
  if (slot === "viewer") await app.left.list.press("F3");
  else {
    await app.left.list.press("Shift+F10");
    await app.menus.choose(FILE_MENU, "Open the page API");
  }
  expect((await api.init()).slot).toBe(slot);
  return { page, app, api, request };
}

/** The page hears that its job is in this state. */
export const jobIn = (api: PageApi, jobId: string, status: string) =>
  api.hear("job.changed", ({ job }) => job.jobId === jobId && job.status === status);
