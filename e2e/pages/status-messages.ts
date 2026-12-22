import { expect, type Locator, type Page } from "@playwright/test";
import { STATUS_INFO_MS } from "../../packages/web-core/src/status/status-messages.ts";
import { JobsBar } from "./jobs-bar.ts";

/** How far from an info's end `expectInfoGoes` looks (the clock runs on while the test talks to the page). */
const INFO_MARGIN_MS = 500;

/** An element as the hit test in the page sees it (the e2e code has no DOM types). */
interface HitElement {
  getBoundingClientRect(): { left: number; top: number; width: number; height: number };
  contains(other: unknown): boolean;
  readonly ownerDocument: { elementFromPoint(x: number, y: number): unknown };
}

/** Whether a press at the element's centre lands in `holder` (the element itself or the band over it). */
async function centreHits(element: Locator, holder: Locator): Promise<boolean> {
  const handle = await holder.elementHandle();
  if (handle === null) throw new Error("The element that should be hit is not shown");
  return element.evaluate(
    (node: HitElement, target: HitElement) => {
      const box = node.getBoundingClientRect();
      const hit = node.ownerDocument.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return hit !== null && target.contains(hit);
    },
    handle as unknown as HitElement,
  );
}

/**
 * The app's message in the status line (owner decision 2026-12-21; they left the header): a live
 * region "Messages". On a desktop it is a band over both panels' status lines, from the left
 * panel's left edge up to All jobs, drawing the status line's surface over the counts under it
 * while a message shows; on a phone it sits in the status line in the count's place. An info goes
 * after 5 s; an error stays until a press on it opens the jobs list (and dismisses it) or, with a
 * mouse, its X at the band's end dismisses it. A message may carry an action (Undo), a button
 * after its text; such an info goes after 10 s.
 */
export class StatusMessages {
  readonly #page: Page;
  readonly region: Locator;

  constructor(page: Page) {
    this.#page = page;
    this.region = page.getByRole("status", { name: "Messages", exact: true });
  }

  /** The error itself, a button named by its text. */
  get error(): Locator {
    return this.region.getByRole("button", { name: /^(?!Dismiss the message$)/ });
  }

  /** A message's action, a button after its text named by it (Undo after opening a tab set). */
  action(label: string): Locator {
    return this.region.getByRole("button", { name: label, exact: true });
  }

  /** The small X after an error (desktop). */
  get dismissButton(): Locator {
    return this.region.getByRole("button", { name: "Dismiss the message", exact: true });
  }

  /** An info shows (it goes after 5 s), e.g. "Reloaded /work/src" after a reload. */
  async expectInfo(text: string): Promise<void> {
    await expect(this.region).toHaveText(text);
  }

  /** No message shows (the line shows its count again). */
  async expectNone(timeout?: number): Promise<void> {
    await expect(this.region).toHaveText("", timeout === undefined ? {} : { timeout });
  }

  /**
   * The info shown goes by itself after its time (`STATUS_INFO_MS`, on the page's clock): it still
   * shows just before, and no message shows after it.
   */
  async expectInfoGoes(): Promise<void> {
    const text = await this.region.textContent();
    await this.#page.clock.runFor(STATUS_INFO_MS - INFO_MARGIN_MS);
    await expect(this.region).toHaveText(text ?? "");
    await this.#page.clock.runFor(INFO_MARGIN_MS * 2);
    await this.expectNone();
  }

  /**
   * Desktop: the band starts at the left panel's left edge, ends right where All jobs starts and
   * never overlaps it (each within 1 px).
   */
  async expectBandSpan(): Promise<void> {
    const band = await this.region.boundingBox();
    const left = await this.#page.getByRole("region", { name: "Left panel", exact: true }).boundingBox();
    const jobs = await new JobsBar(this.#page).all.boundingBox();
    if (band === null || left === null || jobs === null)
      throw new Error("The message band, the left panel or All jobs is not shown");
    expect(Math.abs(band.x - left.x), "starts at the left panel's left edge").toBeLessThanOrEqual(1);
    const end = band.x + band.width;
    expect(end, "never over All jobs").toBeLessThanOrEqual(jobs.x + 0.5);
    expect(jobs.x - end, "ends at All jobs").toBeLessThanOrEqual(1);
    // The band covers the lines' top border too, All jobs sits below it.
    expect(Math.abs(band.y - jobs.y), "on the line's top").toBeLessThanOrEqual(1);
    expect(
      Math.abs(band.y + band.height - (jobs.y + jobs.height)),
      "on the line's bottom",
    ).toBeLessThanOrEqual(1);
  }

  /** Desktop: an error's X sits at the band's end (its padding apart), right before All jobs. */
  async expectDismissAtBandEnd(): Promise<void> {
    const band = await this.region.boundingBox();
    const dismiss = await this.dismissButton.boundingBox();
    if (band === null || dismiss === null) throw new Error("The message band or its X is not shown");
    const gap = band.x + band.width - (dismiss.x + dismiss.width);
    expect(gap, "the X ends the band").toBeGreaterThanOrEqual(0);
    expect(gap, "the X ends the band").toBeLessThanOrEqual(10);
  }

  /** Desktop: a press at the centre of each count lands on the band, which covers it. */
  async expectBandCovers(counts: readonly Locator[]): Promise<void> {
    for (const count of counts) {
      expect(await centreHits(count, this.region), `the band covers ${await count.textContent()}`).toBe(true);
    }
  }

  /** Desktop: nothing lies over the counts (no message shows), each is hit at its centre. */
  async expectCountsUncovered(counts: readonly Locator[]): Promise<void> {
    for (const count of counts) {
      await expect.poll(() => centreHits(count, count), `${await count.textContent()} shows`).toBe(true);
    }
  }

  /** The header carries no messages any more. */
  async expectNoneInHeader(): Promise<void> {
    await expect(this.#page.getByRole("banner").getByRole("status")).toHaveCount(0);
  }
}
