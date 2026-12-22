import { connect, type FrameFile, type FramePage } from "@fdash-app/plugin-sdk/web";
import { attachGestures } from "./gestures.ts";
import { imageSiblings, stepIndex } from "./siblings.ts";
import { FIT, percent, pinchZoom, type Size, scaleOf, stepZoom, type Zoom } from "./zoom.ts";

/**
 * The image viewer's page (brief 8.7): shows the image fdash opened it on through a capability
 * URL, fitted to the window or zoomed, and steps through the folder's other images (listed through
 * fdash, read through capability URLs too). fdash's keys (Escape, F3) and theme reach it through
 * the SDK.
 */

type Shown = Pick<FrameFile, "path" | "displayName">;

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`The page has no #${id}`);
  return found as T;
}

const stage = element<HTMLElement>("stage");
const image = element<HTMLImageElement>("image");
const position = element<HTMLParagraphElement>("position");
const zoomStatus = element<HTMLParagraphElement>("zoom");
const notice = element<HTMLParagraphElement>("notice");
const buttons = {
  previous: element<HTMLButtonElement>("previous"),
  next: element<HTMLButtonElement>("next"),
  zoomOut: element<HTMLButtonElement>("zoom-out"),
  fit: element<HTMLButtonElement>("fit"),
  actual: element<HTMLButtonElement>("actual"),
  zoomIn: element<HTMLButtonElement>("zoom-in"),
  retry: element<HTMLButtonElement>("retry"),
};

/** How long the check whether the image can be read at all may take (m6-plan item 16). */
const PROBE_TIMEOUT_MS = 15_000;

/** Folder pages read at most for Next and Previous (a folder of 20 pages is far beyond a gallery). */
const MAX_LISTING_PAGES = 20;

const samePath = (a: Shown["path"], b: Shown["path"]) => JSON.stringify(a) === JSON.stringify(b);

class ImageViewer {
  readonly #page: FramePage;
  #images: Shown[];
  #index = 0;
  #zoom: Zoom = FIT;
  #natural: Size = { width: 0, height: 0 };
  /** Counts shows, so a late answer for an image left meanwhile is dropped. */
  #showing = 0;

  constructor(page: FramePage, file: Shown) {
    this.#page = page;
    this.#images = [file];
  }

  get #current(): Shown | undefined {
    return this.#images[this.#index];
  }

  /** Lists the folder the image is in; until then (or if it fails) only this image is shown. */
  async loadSiblings(): Promise<void> {
    const current = this.#current;
    if (current === undefined || current.path.segments.length === 0) return;
    const folder = { ...current.path, segments: current.path.segments.slice(0, -1) };
    const entries = [];
    let cursor: string | undefined;
    try {
      for (let page = 0; page < MAX_LISTING_PAGES; page += 1) {
        const listing = await this.#page.call("listDirectory", {
          path: folder,
          ...(cursor === undefined ? {} : { cursor }),
        });
        entries.push(...listing.entries);
        cursor = listing.cursor;
        if (listing.complete || cursor === undefined) break;
      }
    } catch {
      return;
    }
    const images = imageSiblings(entries, (entry) => samePath(entry.path, current.path));
    const index = images.findIndex((entry) => samePath(entry.path, current.path));
    if (index < 0) return;
    this.#images = images;
    this.#index = index;
    this.#update();
  }

  async step(step: -1 | 1 | "first" | "last"): Promise<void> {
    const index = stepIndex(this.#index, this.#images.length, step);
    if (index < 0 || index === this.#index) return;
    this.#index = index;
    const shown = this.#current;
    // fdash names the viewer after the image and puts the panel's cursor on it (SDK 0.4, OQ-12);
    // an older fdash does not offer it, and a refusal only leaves the title as it was.
    if (shown !== undefined) void this.#page.showing(shown.path).catch(() => false);
    await this.show();
  }

  /** Shows the current image, fitted; asks fdash again for its URL once when it fails (expired). */
  async show(): Promise<void> {
    const shown = this.#current;
    if (shown === undefined) return;
    this.#showing += 1;
    const token = this.#showing;
    this.#zoom = FIT;
    notice.hidden = true;
    buttons.retry.hidden = true;
    image.alt = shown.displayName;
    stage.setAttribute("aria-label", shown.displayName);
    this.#update();
    let url: string | undefined;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        url = undefined;
        url = (await this.#page.fileUrl(shown.path)).url;
        if (token !== this.#showing) return;
        image.src = url;
        await image.decode();
        if (token !== this.#showing) return;
        this.#natural = { width: image.naturalWidth, height: image.naturalHeight };
        this.layout();
        return;
      } catch {
        if (token !== this.#showing) return;
      }
    }
    // A picture that does not decode is either unreadable (fdash or the connection is gone: Retry
    // helps, m6-plan item 16) or in a format the browser cannot show (it does not).
    const readable = url !== undefined && (await canRead(url));
    if (token !== this.#showing) return;
    notice.textContent = readable
      ? "This image could not be shown: the browser cannot read its format, or it is damaged."
      : "This image could not be read: fdash did not answer.";
    notice.hidden = false;
    buttons.retry.hidden = readable;
  }

  zoomTo(zoom: Zoom): void {
    const centre = {
      x: (stage.scrollLeft + stage.clientWidth / 2) / Math.max(1, stage.scrollWidth),
      y: (stage.scrollTop + stage.clientHeight / 2) / Math.max(1, stage.scrollHeight),
    };
    this.#zoom = zoom;
    this.layout();
    // Keep the point in the middle where it was.
    stage.scrollLeft = centre.x * stage.scrollWidth - stage.clientWidth / 2;
    stage.scrollTop = centre.y * stage.scrollHeight - stage.clientHeight / 2;
  }

  zoomStep(direction: "in" | "out"): void {
    this.zoomTo(stepZoom(this.scale, direction));
  }

  get scale(): number {
    return scaleOf(this.#zoom, this.#natural, { width: stage.clientWidth, height: stage.clientHeight });
  }

  /** The zoom follows the window (Fit), rather than a chosen scale. */
  get fitted(): boolean {
    return this.#zoom.kind === "fit";
  }

  get fits(): boolean {
    return stage.scrollWidth <= stage.clientWidth && stage.scrollHeight <= stage.clientHeight;
  }

  /** Sizes the picture for the zoom and the stage (also when the window changes). */
  layout(): void {
    const { scale } = this;
    image.style.setProperty("--image-width", `${String(this.#natural.width * scale)}px`);
    image.style.setProperty("--image-height", `${String(this.#natural.height * scale)}px`);
    // Large zoom shows pixels as squares rather than blurring them.
    image.classList.toggle("pixels", scale >= 3);
    this.#update();
  }

  #update(): void {
    const count = this.#images.length;
    const name = this.#current?.displayName ?? "";
    position.textContent = count > 1 ? `${String(this.#index + 1)} of ${String(count)} · ${name}` : name;
    buttons.previous.disabled = this.#index <= 0;
    buttons.next.disabled = this.#index >= count - 1;
    const loaded = this.#natural.width > 0;
    zoomStatus.textContent = !loaded
      ? ""
      : this.#zoom.kind === "fit"
        ? `Fit · ${percent(this.scale)}`
        : percent(this.scale);
  }
}

/** Whether fdash serves the file at `url` now (a small request, without the content). */
async function canRead(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, {
      method: "HEAD",
      credentials: "omit",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    return response.ok;
  } catch {
    return false;
  }
}

function bindKeys(viewer: ImageViewer): void {
  window.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.target instanceof HTMLButtonElement && (event.key === " " || event.key === "Enter")) return;
    const act = (): boolean => {
      switch (event.key) {
        case "ArrowLeft":
          if (!viewer.fits) return false;
          void viewer.step(-1);
          return true;
        case "ArrowRight":
          if (!viewer.fits) return false;
          void viewer.step(1);
          return true;
        case "PageUp":
          void viewer.step(-1);
          return true;
        case "PageDown":
        case " ":
          void viewer.step(1);
          return true;
        case "Home":
          void viewer.step("first");
          return true;
        case "End":
          void viewer.step("last");
          return true;
        case "+":
        case "=":
          viewer.zoomStep("in");
          return true;
        case "-":
          viewer.zoomStep("out");
          return true;
        case "0":
          viewer.zoomTo(FIT);
          return true;
        case "1":
          viewer.zoomTo({ kind: "scale", scale: 1 });
          return true;
        default:
          return false;
      }
    };
    if (act()) event.preventDefault();
  });
}

function bindButtons(viewer: ImageViewer): void {
  buttons.previous.addEventListener("click", () => void viewer.step(-1));
  buttons.next.addEventListener("click", () => void viewer.step(1));
  buttons.zoomOut.addEventListener("click", () => viewer.zoomStep("out"));
  buttons.zoomIn.addEventListener("click", () => viewer.zoomStep("in"));
  buttons.fit.addEventListener("click", () => viewer.zoomTo(FIT));
  buttons.actual.addEventListener("click", () => viewer.zoomTo({ kind: "scale", scale: 1 }));
  buttons.retry.addEventListener("click", () => void viewer.show());
  // A double click switches between fitted and the image's own size.
  stage.addEventListener("dblclick", () => viewer.zoomTo(viewer.fitted ? { kind: "scale", scale: 1 } : FIT));
}

async function start(): Promise<void> {
  const page = await connect(window);
  document.documentElement.lang = page.locale;
  const file = page.file;
  if (file === undefined) {
    position.textContent = "No image to show.";
    return;
  }
  const viewer = new ImageViewer(page, file);
  bindKeys(viewer);
  bindButtons(viewer);
  attachGestures(stage, {
    pannable: () => !viewer.fits,
    pan: (dx, dy) => {
      stage.scrollLeft -= dx;
      stage.scrollTop -= dy;
    },
    swipe: (direction) => void viewer.step(direction),
    pinchStart: () => viewer.scale,
    pinch: (startScale, ratio) => viewer.zoomTo(pinchZoom(startScale, ratio)),
  });
  new ResizeObserver(() => viewer.layout()).observe(stage);
  page.onFocus(() => stage.focus());
  stage.focus();
  await viewer.show();
  await viewer.loadSiblings();
}

void start();
