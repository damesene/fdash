import { expect, test } from "./fixtures/test.ts";
import { writeViewerFiles } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import type { OpenTimeline } from "./pages/viewer-timeline.ts";

/**
 * Opening a viewer, measured (m6-plan item 17): Enter on a small text file until its text is
 * painted, several times; the median and the requests of the last opening are attached to the
 * report and printed. The same measurement as the owner's on the preview (five steps one after
 * the other), here against the local e2e server, so before and after compare.
 */
const OPENINGS = 7;

// It measures real speed: the page's own clock and the viewer's fade-in as a user has them (the
// one spec that opts out of the controlled clock and reduced motion, docs/testing.md).
test.use({ realClock: true, reducedMotion: "no-preference" });

test("a small text file opens in its viewer without waiting for avoidable requests", async ({ page }) => {
  const app = new FdashApp(page);
  writeViewerFiles();
  await app.viewerTimeline.record();
  await app.open();
  await app.left.goTo("/work/texts");
  await app.left.cursorTo("hello.txt");
  const timelines: OpenTimeline[] = [];
  for (let opening = 0; opening < OPENINGS; opening += 1) {
    app.viewerTimeline.reset();
    await app.left.list.press("Enter");
    timelines.push(await app.viewerTimeline.measure());
    await expect(app.viewers.textOf("hello.txt")).toHaveText("Hello from fdash\nčeština, 日本語\n");
    await app.viewers.close("hello.txt");
  }
  const times = timelines.map((timeline) => timeline.painted).sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)] ?? 0;
  const last = timelines.at(-1)?.steps ?? [];
  const report = [
    `Viewer open to content painted: median ${String(median)} ms (${times.join(", ")})`,
    ...last.map(
      (step) => `  ${String(step.start).padStart(4)} to ${String(step.end).padStart(4)} ms  ${step.what}`,
    ),
  ].join("\n");
  // Printed for the person measuring (the list reporter shows no annotations).
  process.stdout.write(`${report}\n`);
  test.info().annotations.push({ type: "viewer-open", description: report });
  // An ordinary file is not offered to the archive providers first (item 17, part 2).
  expect(last.map((step) => step.what)).not.toContainEqual(expect.stringContaining("/mounts/providers"));
});
