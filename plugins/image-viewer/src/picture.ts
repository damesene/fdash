import {
  type FileAccess,
  type FrameFile,
  type FramePage,
  type FrameRendition,
  fileAccess,
} from "@fdash-app/plugin-sdk/web";
import { decodePlaceholder, placeholderSize } from "./placeholder.ts";
import type { RenditionStore } from "./rendition-store.ts";
import {
  askAgain,
  browserShows,
  firstSource,
  fittedSize,
  neededEdge,
  type SizeSettings,
  sourceAfterRendition,
  upgradeFor,
} from "./sources.ts";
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
 * rendition of the size the settings choose for the stage, then, as zoom draws more pixels than
 * the rendition has, a larger rendition (1024, then 2048) and the original only past the largest
 * or at Actual size, each swapped in once decoded in the same layout box (no jump). A picture fdash offers
 * no rendition of, or whose original is not larger than its rendition, loads the original at once.
 * `natural` is the size zoom works in: the source's own once known, else what is drawn.
 */
export class Picture {
  readonly shown: Shown;
  readonly #page: FramePage;
  /** The original's content URL, renewed by the SDK's rule (the same on every page). */
  readonly #access: FileAccess;
  readonly #elements: PictureElements;
  readonly #store: RenditionStore;
  readonly #settings: () => SizeSettings;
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
  /** The decoded rendition's size and its bucket, while it is drawn. */
  #rendition: (Size & { readonly edge: number }) | undefined;
  /** A larger rendition or the original is on its way (the original once; a failure keeps what is drawn). */
  #upgrading = false;

  constructor(options: {
    readonly shown: Shown;
    readonly page: FramePage;
    readonly elements: PictureElements;
    readonly store: RenditionStore;
    /** The size settings as they are now. */
    readonly settings: () => SizeSettings;
    readonly current: () => boolean;
    readonly relayout: (rebase?: number) => void;
  }) {
    this.shown = options.shown;
    this.#page = options.page;
    this.#access = fileAccess(options.page, options.shown.path);
    this.#elements = options.elements;
    this.#store = options.store;
    this.#settings = options.settings;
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
    const offer = await this.#offer(stage);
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

  /**
   * The rendition at the settings' size: asked before the source's size is known (fdash's own
   * ask while the page loaded answers it), and once more when that size calls for another bucket.
   */
  async #offer(stage: Size): Promise<FrameRendition | undefined> {
    const { path } = this.shown;
    const first = await this.#page
      .rendition(path, fittedSize(this.#settings(), stage, devicePixelRatio, undefined))
      .catch(() => undefined);
    if (first?.pixelSize === undefined || !this.#current()) return first;
    const wanted = fittedSize(this.#settings(), stage, devicePixelRatio, first.pixelSize);
    if (!askAgain(wanted, first)) return first;
    const again = await this.#page.rendition(path, wanted).catch(() => undefined);
    return again === undefined ? first : { ...first, ...again };
  }

  /**
   * As the zoom changes (called on layout): Actual size loads the original; more pixels drawn than
   * the rendition has load a larger rendition first, the original past the largest.
   */
  upgradeIfNeeded(scale: number, fitted: boolean, actual: boolean): void {
    const rendition = this.#rendition;
    if (this.#drawn !== "rendition" || rendition === undefined || this.#upgrading) return;
    const source = this.#sourceKnown ? this.#natural : undefined;
    const stage = stageSize(this.#elements.stage);
    const fittedEdge = fitted ? fittedSize(this.#settings(), stage, devicePixelRatio, source) : undefined;
    const needed = neededEdge({ scale, fitted: fittedEdge, devicePixelRatio, source });
    const next = upgradeFor({ needed, rendition, actual });
    if (next === "keep") return;
    this.#upgrading = true;
    if (next === "larger") void this.#drawLarger(needed, rendition.edge);
    else if (browserShows(this.shown.displayName)) void this.#drawOriginal();
  }

  /**
   * A rendition larger than the one shown, decoded off screen and swapped in; when fdash has none
   * larger, the original (a format the browser draws only).
   */
  async #drawLarger(needed: number, shownEdge: number): Promise<void> {
    const offer = await this.#page.rendition(this.shown.path, needed).catch(() => undefined);
    if (!this.#current()) return;
    if (offer?.url === undefined || offer.edge === undefined || offer.edge <= shownEdge) {
      if (browserShows(this.shown.displayName)) await this.#drawOriginal();
      return;
    }
    const decoding = new Image();
    decoding.src = offer.url;
    try {
      await decoding.decode();
    } catch {
      return;
    }
    if (!this.#current() || this.#drawn !== "rendition") return;
    this.#elements.image.src = offer.url;
    this.#rendition = { width: decoding.naturalWidth, height: decoding.naturalHeight, edge: offer.edge };
    this.#upgrading = false;
    // A zoom past this one asks again.
    this.#relayout();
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
    const path = this.shown.path;
    // An expired token: fdash's hints give a fresh URL for the same bucket (no error shown).
    const renew = async () => (await this.#page.rendition(path, rendition.edge))?.url;
    const src = await this.#store.loadFresh(keyOf(this.shown), rendition.url, renew);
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
    this.#rendition = { ...decoded, edge: rendition.edge };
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
    try {
      // An element cannot see the answer's status: a failure asks fdash for a new URL, once.
      return await this.#access.load(async (url): Promise<Outcome> => {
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
      });
    } catch {
      return this.#current() ? "failed" : "stale";
    }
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
