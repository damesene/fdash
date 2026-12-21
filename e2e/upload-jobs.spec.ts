import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT, workNames, writeComputerFile } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * An upload is a job (owner decision 2026-12-21, ADR-0029), on a desktop and a phone alike: one
 * job per user action, shown with the other jobs, its progress live, cancellable with its X, kept
 * in the history. Existing names are asked about before the job starts.
 */

const read = (path: string) => readFileSync(join(WORK_ROOT, path), "utf8");

test("several files uploaded at once are one job that ends Done", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.showFolder("/work/dst", "dst");
  await app.upload([
    { name: "one.txt", content: "1" },
    { name: "two.txt", content: "2" },
    { name: "three.txt", content: "3" },
  ]);
  const label = "Upload 3 items to /work/dst";
  await expect(app.notice).toHaveText(`Done: ${label}`);
  expect([read("dst/one.txt"), read("dst/two.txt"), read("dst/three.txt")]).toEqual(["1", "2", "3"]);
  await app.jobs.open();
  await app.jobs.expectRows("Finished", [label]);
  await app.jobs.expectStatus(label, "Done");
});

test("a large upload cancelled with its X stops at once and leaves no partial file", async ({ page }) => {
  const big = writeComputerFile("big.bin", 8 * 1024 * 1024);
  const app = new FdashApp(page);
  await app.open();
  await app.showFolder("/work/dst", "dst");
  const throttle = await app.traffic.throttleUploads(256 * 1024);
  await app.uploadFromDisk([big]);
  const label = 'Upload "big.bin" to /work/dst';
  // The file is on its way: the server writes it under a temporary name.
  await expect
    .poll(() => workNames("dst").some((name) => name.startsWith(".fdash-upload-")), { timeout: 15_000 })
    .toBe(true);
  await app.jobsBar.button(label, "Cancel").click();
  await expect(app.notice).toHaveText(`Cancelled: ${label}`);
  await throttle.restore();
  await expect.poll(() => workNames("dst")).toEqual(["c.txt"]);
  await app.jobs.open();
  await app.jobs.expectStatus(label, "Cancelled");
});

test("an existing name is asked about before the upload starts", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.showFolder("/work/dst", "dst");
  await app.upload([
    { name: "c.txt", content: "new C" },
    { name: "d.txt", content: "D" },
  ]);
  await expect(app.uploadConflict.dialog).toBeVisible();
  // Nothing was sent while the question is open.
  expect(workNames("dst")).toEqual(["c.txt"]);
  await app.uploadConflict.choose("Keep both");
  await expect(app.uploadConflict.dialog).toBeHidden();
  await expect(app.notice).toHaveText("Done: Upload 2 items to /work/dst");
  expect(read("dst/c.txt")).toBe("old C");
  expect(read("dst/d.txt")).toBe("D");
  expect(workNames("dst")).toHaveLength(3);
});
