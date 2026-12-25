import { join } from "node:path";
import { test } from "@playwright/test";
import { DESKTOP_WORK, expectNoCoreErrors, launchOnWork } from "../fixtures/desktop-work.ts";
import { writeMediaFiles } from "../fixtures/media-files.ts";
import { expectThumbnails } from "../pages/thumbnails-rows.ts";

/** The module `thumbnails` in the desktop app: plugins make the renditions in its processes. */
test("shows thumbnails that plugins make", async () => {
  const { dataDir, electron, app } = await launchOnWork();
  try {
    writeMediaFiles(join(DESKTOP_WORK, "media"));
    await app.left.goTo("/work/media");
    await expectThumbnails(app.left, ["a-red.png", "b-wide.png"], ["guide.pdf"]);
  } finally {
    await electron.close();
  }
  expectNoCoreErrors(dataDir);
});
