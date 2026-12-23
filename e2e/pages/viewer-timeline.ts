import { expect, type Page, type Request } from "@playwright/test";

/** One request of a viewer's opening, in milliseconds from the key press. */
interface TimelineStep {
  readonly what: string;
  readonly start: number;
  readonly end: number;
}

/** How long one opening took and what it waited for. */
export interface OpenTimeline {
  /** From the key press to the first frame painted with the file's content and visible. */
  readonly painted: number;
  /** The requests made meanwhile, in the order they started. */
  readonly steps: readonly TimelineStep[];
}

/**
 * Stamps, in every document of the page (the app and each viewer's frame, also sandboxed ones),
 * moments on one clock (`performance.timeOrigin + performance.now()`, comparable across
 * documents): the app records F3 and Enter presses and the first animation frame in which the
 * viewer's frame is visible (not hidden by opacity); a viewer page records the first animation
 * frame after its text region (`pre`, the text viewer's) got text.
 */
const STAMPS = `(() => {
  const now = () => performance.timeOrigin + performance.now();
  if (window === window.top) {
    window.__fdashTimeline = { pressed: 0, shown: 0 };
    window.addEventListener("keydown", (event) => {
      if (event.key !== "F3" && event.key !== "Enter") return;
      const timeline = window.__fdashTimeline;
      timeline.pressed = now();
      timeline.shown = 0;
      const watch = () => {
        const frame = document.querySelector('[data-testid="viewer-page"]');
        if (frame !== null && getComputedStyle(frame).opacity === "1") timeline.shown = now();
        else requestAnimationFrame(watch);
      };
      requestAnimationFrame(watch);
    }, true);
    return;
  }
  window.__fdashPainted = 0;
  const observer = new MutationObserver(() => {
    const text = document.querySelector("pre");
    if (text === null || text.textContent === "") return;
    observer.disconnect();
    requestAnimationFrame(() => { window.__fdashPainted = now(); });
  });
  observer.observe(document, { subtree: true, childList: true, characterData: true });
})()`;

/**
 * Measures opening a viewer (m6-plan item 17): the time from the key press to the content
 * painted, and the requests it waited for. The frame's page reports when its text arrived; the app
 * when the frame became visible; the later of the two is when the user sees the content.
 */
export class ViewerTimeline {
  readonly #page: Page;
  #requests: { readonly request: Request; readonly start: number; end: number }[] = [];

  constructor(page: Page) {
    this.#page = page;
  }

  /** Starts stamping (call before opening the app) and records the requests from now on. */
  async record(): Promise<void> {
    await this.#page.addInitScript(STAMPS);
    this.#page.on("request", (request) => {
      this.#requests.push({ request, start: Date.now(), end: 0 });
    });
    const finish = (request: Request) => {
      const entry = this.#requests.find((each) => each.request === request);
      if (entry !== undefined) entry.end = Date.now();
    };
    this.#page.on("requestfinished", finish);
    this.#page.on("requestfailed", finish);
  }

  /** Forgets the requests seen so far (call just before the key press). */
  reset(): void {
    this.#requests = [];
  }

  /**
   * Waits until the open viewer painted its text and answers the timeline of the opening since
   * the last F3 or Enter.
   */
  async measure(): Promise<OpenTimeline> {
    const app = this.#page.mainFrame();
    const viewer = async () => {
      for (const frame of this.#page.frames()) {
        if (frame === app) continue;
        const painted = Number(await frame.evaluate("window.__fdashPainted ?? 0").catch(() => 0));
        if (painted > 0) return painted;
      }
      return 0;
    };
    let timeline: OpenTimeline | null = null;
    // Looked at every 20 ms (real time: this measures the viewer's real speed).
    await expect
      .poll(
        async () => {
          const marks = await app.evaluate<{ pressed: number; shown: number }>("window.__fdashTimeline");
          const painted = await viewer();
          if (marks.shown === 0 || painted === 0) return false;
          const pressedWall = Number(
            await app.evaluate(
              `Date.now() - (performance.timeOrigin + performance.now() - ${String(marks.pressed)})`,
            ),
          );
          timeline = {
            painted: Math.round(Math.max(painted, marks.shown) - marks.pressed),
            steps: this.#requests
              .filter((entry) => entry.start >= pressedWall - 5)
              .map((entry) => ({
                what: requestLabel(entry.request),
                start: Math.round(entry.start - pressedWall),
                end: Math.round((entry.end || Date.now()) - pressedWall),
              })),
          };
          return true;
        },
        { message: "The viewer did not paint its content in 10 s", timeout: 10_000, intervals: [20] },
      )
      .toBe(true);
    if (timeline === null) throw new Error("The viewer's timeline was not taken");
    return timeline;
  }
}

/** A request as a timeline shows it: method and path, file and capability tokens shortened. */
function requestLabel(request: Request): string {
  const url = new URL(request.url());
  const path = url.pathname
    .replace(/\/content\/[^/]+/, "/content/…")
    .replace(/\/plugins\/([^/]+)\/assets\/[^/]+\//, "/plugins/$1/assets/…/");
  return `${request.method()} ${path}`;
}
