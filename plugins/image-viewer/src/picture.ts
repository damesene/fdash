import type { FrameFile, FramePage } from "@fdash-app/plugin-sdk/web";
import { decodePlaceholder, placeholderSize } from "./placeholder.ts";
import type { RenditionStore } from "./rendition-store.ts";
import { browserShows, firstSource, fittedEdge, needsOriginal, sourceAfterRendition } from "./sources.ts";
import type { Size } from "./zoom.ts";

/** An image the viewer steps through: its path, name and, from the listing, its size in bytes. */
export type Shown = Pick<FrameFile, "path" | "displayName" | "size">;

/** What is drawn in the picture's place now. */
export type Drawn = "none" | "placeholder" | "rendition" | "original";

/** How a load ended: drawn, gone stale (another image is shown now) or failed. */
type Outcome = "drawn" | "stale" | "failed";

export interface PictureElements {
  readonly stage: HTMLElement;
  readonly image: HTMLImageElement;
  readonly placeholder: HTMLImageElement;
}

/** The key the rendition store holds an image under. */
export const keyOf = (shown: Shown): string => JSON.stringify(shown.path);

/**
 * One image's picture (ADR-0034, viewer use): the placeholder fdash holds at once, then a
 * rendition sized to the stage, then the original only when zoom draws more pixels than the
 * rendition has, swapped in once decoded in the same layout box (no jump). A picture fdash offers
 * no rendition of, or whose original is not larger than its rendition, loads the original at once.
 * `natural` is the size zoom works in: the source's own once known, else what is drawn.
 */
export class Picture {
  readonly shown: Shown;
  readonly #page: FramePage;
  readonly #elements: PictureElements;
  readonly #store: RenditionStore;
  /** Whether this picture is still the one shown. */
  readonly #current: () => boolean;
  /**
   * Lays the picture out again (the size or what is drawn changed). `rebase` is set when the
   * source's size became known only now: the factor a chosen scale changes by to keep the box.
   */
  readonly #relayout: (rebase?: number) => void;
  #natural: Size = { width: 0, height: 0 };
  #sourceKnown = false;
  #drawn: Drawn = "none";
  /** The decoded rendition's size, while it is drawn. */
  #rendition: Size | undefined;
  /** The original was asked for (once; a failure keeps the rendition). */
  #upgrading = false;

  constructor(options: {
    readonly shown: Shown;
    readonly page: FramePage;
    readonly elements: PictureElements;
    readonly store: RenditionStore;
    readonly current: () => boolean;
    readonly relayout: (rebase?: number) => void;
  }) {
    this.shown = options.shown;
    this.#page = options.page;
    this.#elements = options.elements;
    this.#store = options.store;
    this.#current = options.current;
    this.#relayout = options.relayout;
  }

  get natural(): Size {
    return this.#natural;
  }

  get drawn(): Drawn {
    return this.#drawn;
  }

  /** Whether `natural` is the source image's own size (so zoom percentages are true). */
  get sourceKnown(): boolean {
    return this.#sourceKnown;
  }

  /**
   * Draws the placeholder, then the rendition or the original; `failed` when nothing could be
   * drawn but the placeholder (the caller explains why), `stale` when another image came first.
   */
  async load(): Promise<Outcome> {
    const { shown } = this;
    const stage = stageSize(this.#elements.stage);
    const offer = await this.#page
      .rendition(shown.path, fittedEdge(stage, devicePixelRatio, undefined))
      .catch(() => undefined);
    if (!this.#current()) return "stale";
    if (offer?.pixelSize !== undefined) this.#setSource(offer.pixelSize);
    this.#drawPlaceholder(offer?.placeholder, stage);
    const rendition =
      offer?.url === undefined || offer.edge === undefined ? undefined : { url: offer.url, edge: offer.edge };
    // The file's size decides when its pixel size is unknown; the opened file's may be unknown too.
    const sizeNeeded = rendition !== undefined && offer?.pixelSize === undefined && shown.size === undefined;
    const bytes = sizeNeeded ? await this.#bytes() : shown.size;
    if (!this.#current()) return "stale";
    const facts = { name: shown.displayName, bytes, rendition, pixelSize: offer?.pixelSize };
    if (rendition !== undefined && firstSource(facts) === "rendition") {
      const drawn = await this.#drawRendition(rendition);
      if (drawn !== "failed" || !browserShows(shown.displayName)) return drawn;
    }
    return this.#drawOriginal();
  }

  /** Loads the original when zoom draws more pixels than the rendition has (called on layout). */
  upgradeIfNeeded(scale: number, fitted: boolean): void {
    const rendition = this.#rendition;
    if (this.#drawn !== "rendition" || rendition === undefined || this.#upgrading) return;
    if (!browserShows(this.shown.displayName)) return;
    const source = this.#sourceKnown ? this.#natural : undefined;
    if (!needsOriginal({ scale, fitted, devicePixelRatio, source, rendition })) return;
    this.#upgrading = true;
    void this.#drawOriginal();
  }

  /** The file's size in bytes, asked of fdash; `undefined` when it does not answer. */
  async #bytes(): Promise<number | undefined> {
    const entry = await this.#page.call("stat", { path: this.shown.path }).catch(() => undefined);
    return entry?.size;
  }

  #setSource(size: Size): void {
    this.#natural = { width: size.width, height: size.height };
    this.#sourceKnown = true;
  }

  #drawPlaceholder(placeholder: Parameters<typeof decodePlaceholder>[0], stage: Size): void {
    const decoded = decodePlaceholder(placeholder);
    if (decoded === undefined) return;
    if (!this.#sourceKnown) this.#natural = placeholderSize(decoded.aspectRatio, stage);
    this.#elements.placeholder.src = decoded.src;
    this.#elements.placeholder.hidden = false;
    this.#drawn = "placeholder";
    this.#relayout();
  }

  async #drawRendition(rendition: { readonly url: string; readonly edge: number }): Promise<Outcome> {
    const src = await this.#store.load(keyOf(this.shown), rendition.url);
    if (!this.#current()) return "stale";
    if (src === undefined) return "failed";
    const { image } = this.#elements;
    try {
      image.src = src;
      await image.decode();
    } catch {
      return this.#current() ? "failed" : "stale";
    }
    if (!this.#current()) return "stale";
    const decoded = { width: image.naturalWidth, height: image.naturalHeight };
    this.#rendition = decoded;
    const known = this.#sourceKnown ? this.#natural : undefined;
    const source = sourceAfterRendition(known, decoded, rendition.edge);
    if (source === undefined) {
      this.#natural = decoded;
      // The rendition is made now, so fdash may know the source's size: ask once more.
      void this.#askSource(rendition.edge);
    } else this.#setSource(source);
    this.#show("rendition");
    return "drawn";
  }

  async #askSource(edge: number): Promise<void> {
    const offer = await this.#page.rendition(this.shown.path, edge).catch(() => undefined);
    if (offer?.pixelSize === undefined || !this.#current() || this.#sourceKnown) return;
    this.#setSource(offer.pixelSize);
    this.#relayout();
  }

  /**
   * The original through its capability URL. Replacing a rendition, it is decoded off screen first,
   * so the sharper image takes the softer one's place at once; else it is drawn directly (as SVG
   * must be: Chrome does not decode an SVG image outside the document).
   */
  async #drawOriginal(): Promise<Outcome> {
    const { image } = this.#elements;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const { url } = await this.#page.fileUrl(this.shown.path);
        if (!this.#current()) return "stale";
        const replacing = this.#drawn === "rendition";
        if (replacing) {
          const decoding = new Image();
          decoding.src = url;
          await decoding.decode();
          if (!this.#current()) return "stale";
        }
        image.src = url;
        await image.decode().catch((error: unknown) => {
          if (!replacing) throw error;
        });
        if (!this.#current()) return "stale";
        // Zoom worked in the rendition's size while the source's was unknown: rebase it.
        const before = this.#sourceKnown ? undefined : this.#natural.width;
        this.#setSource({ width: image.naturalWidth, height: image.naturalHeight });
        this.#rendition = undefined;
        const rebase =
          before === undefined || before <= 0 || this.#drawn !== "rendition"
            ? undefined
            : before / this.#natural.width;
        this.#show("original", rebase);
        return "drawn";
      } catch {
        if (!this.#current()) return "stale";
      }
    }
    return "failed";
  }

  #show(drawn: "rendition" | "original", rebase?: number): void {
    this.#drawn = drawn;
    this.#elements.image.classList.remove("pending");
    this.#elements.placeholder.hidden = true;
    this.#relayout(rebase);
  }
}

/** The stage's size in CSS pixels. */
export function stageSize(stage: HTMLElement): Size {
  return { width: stage.clientWidth, height: stage.clientHeight };
}
