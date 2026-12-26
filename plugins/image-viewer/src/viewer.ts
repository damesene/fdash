import { type FramePage, fileAccess, type ViewerChrome } from "@fdash-app/plugin-sdk/web";
import { keyOf, Picture, type Shown, stageSize } from "./picture.ts";
import type { RenditionStore } from "./rendition-store.ts";
import { imageSiblings, stepIndex } from "./siblings.ts";
import { firstSource, fittedSize, type SizeSettings } from "./sources.ts";
import { FIT, percent, savedZoom, scaleOf, stepZoom, type Zoom } from "./zoom.ts";

/** How long the check whether the image can be read at all may take (m6-plan item 16). */
const PROBE_TIMEOUT_MS = 15_000;

/** Folder pages read at most for Next and Previous (a folder of 20 pages is far beyond a gallery). */
const MAX_LISTING_PAGES = 20;

const samePath = (a: Shown["path"], b: Shown["path"]) => JSON.stringify(a) === JSON.stringify(b);

export interface ViewerElements {
  readonly stage: HTMLElement;
  readonly picture: HTMLElement;
  readonly image: HTMLImageElement;
  readonly placeholder: HTMLImageElement;
  readonly position: HTMLElement;
  readonly zoomStatus: HTMLElement;
  readonly previous: HTMLButtonElement;
  readonly next: HTMLButtonElement;
}

/**
 * The image viewer (brief 8.7): the image fdash opened it on, fitted to the stage or zoomed, and
 * the folder's other images a step away (listed through fdash). Each image is a {@link Picture}:
 * placeholder, rendition, original as needed (ADR-0034, viewer use); the next and previous
 * images' renditions are fetched ahead into the {@link RenditionStore}.
 */
export class ImageViewer {
  readonly #page: FramePage;
  readonly #el: ViewerElements;
  readonly #chrome: ViewerChrome;
  readonly #store: RenditionStore;
  #settings: SizeSettings;
  #images: Shown[];
  #index = 0;
  #zoom: Zoom = FIT;
  /** The zoom the opened image was left at, until its own size is known: a scale is of that size. */
  #left: Zoom | undefined;
  #picture: Picture;
  /** Keys of the images whose renditions are wanted now (shown, next, previous). */
  #wanted = new Set<string>();

  constructor(
    page: FramePage,
    file: Shown,
    ui: { readonly elements: ViewerElements; readonly chrome: ViewerChrome },
    store: RenditionStore,
    settings: SizeSettings,
  ) {
    this.#page = page;
    this.#el = ui.elements;
    this.#chrome = ui.chrome;
    this.#settings = settings;
    this.#store = store;
    this.#images = [file];
    this.#left = savedZoom(page.state);
    this.#picture = this.#pictureOf(file);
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
    this.#images = images.map(({ path, displayName, size }) => ({
      path,
      displayName,
      ...(size === undefined ? {} : { size }),
    }));
    this.#index = index;
    this.#update();
    this.#prefetchNeighbours(this.#picture.drawn !== "none");
  }

  async step(step: -1 | 1 | "first" | "last"): Promise<void> {
    const index = stepIndex(this.#index, this.#images.length, step);
    if (index < 0 || index === this.#index) return;
    this.#index = index;
    this.#left = undefined;
    const shown = this.#current;
    // fdash names the viewer after the image and puts the panel's cursor on it (plugin API 0.4, OQ-12);
    // an older fdash does not offer it, and a refusal only leaves the title as it was.
    if (shown !== undefined) void this.#page.showing(shown.path).catch(() => false);
    await this.show();
  }

  /** Shows the current image, fitted: placeholder, rendition or original (see {@link Picture}). */
  async show(): Promise<void> {
    const shown = this.#current;
    if (shown === undefined) return;
    const { image, placeholder, stage } = this.#el;
    const picture = this.#pictureOf(shown);
    this.#picture = picture;
    this.#zoom = FIT;
    this.#chrome.clear();
    image.classList.add("pending");
    image.removeAttribute("src");
    placeholder.hidden = true;
    image.alt = shown.displayName;
    stage.setAttribute("aria-label", shown.displayName);
    stage.setAttribute("aria-busy", "true");
    this.#update();
    // Stepping on cancels what is no longer next to the shown image; the new neighbours are
    // fetched once the shown image is drawn, so they never slow it down.
    this.#prefetchNeighbours(false);
    const outcome = await picture.load();
    if (outcome === "stale") return;
    stage.setAttribute("aria-busy", "false");
    this.#prefetchNeighbours(true);
    if (outcome === "drawn") return;
    // The picture stays in its place, named after the file, with the browser's look of a broken image.
    image.classList.remove("pending");
    placeholder.hidden = true;
    // A picture that does not decode is either unreadable (fdash or the connection is gone: Retry
    // helps, m6-plan item 16) or in a format the browser cannot show (it does not).
    const readable = await canRead(this.#page, shown);
    if (picture !== this.#picture) return;
    this.#chrome.fail(
      readable
        ? "This image could not be shown: the browser cannot read its format, or it is damaged."
        : "This image could not be read: fdash did not answer.",
      { retry: !readable },
    );
  }

  zoomTo(zoom: Zoom): void {
    const { stage } = this.#el;
    const centre = {
      x: (stage.scrollLeft + stage.clientWidth / 2) / Math.max(1, stage.scrollWidth),
      y: (stage.scrollTop + stage.clientHeight / 2) / Math.max(1, stage.scrollHeight),
    };
    this.#zoom = zoom;
    this.#left = undefined;
    this.layout();
    // Keep the point in the middle where it was.
    stage.scrollLeft = centre.x * stage.scrollWidth - stage.clientWidth / 2;
    stage.scrollTop = centre.y * stage.scrollHeight - stage.clientHeight / 2;
  }

  zoomStep(direction: "in" | "out"): void {
    this.zoomTo(stepZoom(this.scale, direction));
  }

  get scale(): number {
    return scaleOf(this.#zoom, this.#picture.natural, stageSize(this.#el.stage));
  }

  /** The zoom follows the window (Fit), rather than a chosen scale. */
  get fitted(): boolean {
    return this.#zoom.kind === "fit";
  }

  get fits(): boolean {
    const { stage } = this.#el;
    return stage.scrollWidth <= stage.clientWidth && stage.scrollHeight <= stage.clientHeight;
  }

  /**
   * Sizes the picture for the zoom and the stage (also when the window changes), and asks for the
   * original when the zoom now draws more pixels than the rendition has. `rebase` keeps the box of
   * a chosen scale when the source's size became known only now (100 % stays 100 %).
   */
  layout(rebase?: number): void {
    if (rebase !== undefined && this.#zoom.kind === "scale" && this.#zoom.scale !== 1) {
      this.#zoom = { kind: "scale", scale: this.#zoom.scale * rebase };
    }
    if (this.#left !== undefined && this.#picture.sourceKnown) {
      this.#zoom = this.#left;
      this.#left = undefined;
    }
    const { scale } = this;
    const { natural } = this.#picture;
    const { picture } = this.#el;
    picture.style.setProperty("--image-width", `${String(natural.width * scale)}px`);
    picture.style.setProperty("--image-height", `${String(natural.height * scale)}px`);
    // Large zoom shows pixels as squares rather than blurring them.
    this.#el.image.classList.toggle("pixels", scale >= 3);
    this.#update();
    // Actual size (100 %) shows the original's own pixels.
    const actual = this.#zoom.kind === "scale" && this.#zoom.scale === 1;
    this.#picture.upgradeIfNeeded(scale, this.fitted, actual);
    this.#keepZoom();
  }

  /** Saves the zoom, a scale only of the image's own size (`null`: fitted, as every image starts). */
  #keepZoom(): void {
    if (this.#left !== undefined || !this.#picture.sourceKnown) return;
    this.#page.saveState(this.#zoom.kind === "scale" ? { zoom: this.#zoom.scale } : null);
  }

  /** The size setting or the device changed: the shown picture gets sharper if they ask for more, and the next ones follow them. */
  setSizes(settings: SizeSettings): void {
    if (settings.level === this.#settings.level && settings.isPhone === this.#settings.isPhone) return;
    this.#settings = settings;
    this.layout();
  }

  #pictureOf(shown: Shown): Picture {
    const picture: Picture = new Picture({
      shown,
      page: this.#page,
      elements: this.#el,
      store: this.#store,
      settings: () => this.#settings,
      current: () => this.#picture === picture,
      relayout: (rebase) => this.layout(rebase),
    });
    return picture;
  }

  /**
   * Keeps the shown image's and its neighbours' renditions and drops any other (cancelling their
   * fetches); with `fetch`, fetches the next and previous images' renditions ahead, at the size
   * the shown one is asked at.
   */
  #prefetchNeighbours(fetch: boolean): void {
    const around = [this.#index, this.#index + 1, this.#index - 1]
      .map((index) => this.#images[index])
      .filter((shown) => shown !== undefined);
    this.#wanted = new Set(around.map(keyOf));
    this.#store.keep(around.map(keyOf));
    if (fetch) for (const neighbour of around.slice(1)) void this.#prefetch(neighbour);
  }

  async #prefetch(shown: Shown): Promise<void> {
    const edge = fittedSize(this.#settings, stageSize(this.#el.stage), devicePixelRatio, undefined);
    const offer = await this.#page.rendition(shown.path, edge).catch(() => undefined);
    if (offer?.url === undefined || offer.edge === undefined || !this.#wanted.has(keyOf(shown))) return;
    const rendition = { url: offer.url, edge: offer.edge };
    const facts = { name: shown.displayName, bytes: shown.size, rendition, pixelSize: offer.pixelSize };
    if (firstSource(facts) === "rendition") void this.#store.load(keyOf(shown), rendition.url);
  }

  #update(): void {
    const { position, previous, next, zoomStatus } = this.#el;
    const count = this.#images.length;
    const name = this.#current?.displayName ?? "";
    position.textContent = count > 1 ? `${String(this.#index + 1)} of ${String(count)} · ${name}` : name;
    previous.disabled = this.#index <= 0;
    next.disabled = this.#index >= count - 1;
    const picture = this.#picture;
    // A percentage only of the source's own size; until it is known, only "Fit".
    const shownScale = picture.sourceKnown ? percent(this.scale) : undefined;
    zoomStatus.textContent =
      picture.drawn === "none"
        ? ""
        : this.#zoom.kind === "fit"
          ? shownScale === undefined
            ? "Fit"
            : `Fit · ${shownScale}`
          : (shownScale ?? "");
  }
}

/** Whether fdash serves the file now (a small request, without the content). */
async function canRead(page: FramePage, shown: Shown): Promise<boolean> {
  try {
    const response = await fileAccess(page, shown.path).fetch((url) =>
      fetch(url, { method: "HEAD", credentials: "omit", signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) }),
    );
    return response.ok;
  } catch {
    return false;
  }
}
