import { connect, type FramePage } from "@fdash-app/plugin-sdk/web";
import {
  getDocument,
  InvalidPDFException,
  PasswordException,
  type PDFDocumentProxy,
  type PDFPageProxy,
} from "pdfjs-dist";
import { FIT_WIDTH, pageInView, percent, scaleOf, stepZoom, type Zoom } from "./layout.ts";
import { PDFJS_DATA_FILES, pdfjsDataUrls } from "./pdf-data.ts";

/**
 * The PDF viewer's page (brief 8.7, M1-17): pdf.js reads the document fdash opened it on through a
 * capability URL (in ranges, as pages are needed) and draws each page into a canvas when it scrolls
 * into view. The browser's own PDF viewer cannot run in a sandboxed page under the plugin CSP, and
 * a sandboxed page cannot start a worker, so pdf.js runs its worker code in the page.
 */

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`The page has no #${id}`);
  return found as T;
}

const pages = element<HTMLElement>("pages");
const position = element<HTMLParagraphElement>("position");
const zoomStatus = element<HTMLParagraphElement>("zoom");
const notice = element<HTMLParagraphElement>("notice");
const buttons = {
  previous: element<HTMLButtonElement>("previous"),
  next: element<HTMLButtonElement>("next"),
  zoomOut: element<HTMLButtonElement>("zoom-out"),
  fit: element<HTMLButtonElement>("fit"),
  zoomIn: element<HTMLButtonElement>("zoom-in"),
  retry: element<HTMLButtonElement>("retry"),
};

/** Gap and padding around the pages (`main` in the page's style), left out of the fitted width. */
const STAGE_PADDING_PX = 24;

class PdfView {
  readonly #document: PDFDocumentProxy;
  readonly #first: PDFPageProxy;
  readonly #canvases: HTMLCanvasElement[] = [];
  /** The scale each canvas was drawn at (absent: not drawn, or drawn at an older scale). */
  readonly #drawn = new Map<number, number>();
  #zoom: Zoom = FIT_WIDTH;
  #current = 0;
  readonly #observer: IntersectionObserver;

  constructor(document: PDFDocumentProxy, first: PDFPageProxy) {
    this.#document = document;
    this.#first = first;
    this.#observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting)
            void this.#draw(this.#canvases.indexOf(entry.target as HTMLCanvasElement));
        }
      },
      { root: pages, rootMargin: "100% 0px" },
    );
    for (let index = 0; index < document.numPages; index += 1) {
      const canvas = window.document.createElement("canvas");
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", `Page ${String(index + 1)}`);
      canvas.setAttribute("aria-busy", "true");
      this.#canvases.push(canvas);
      pages.append(canvas);
      this.#observer.observe(canvas);
    }
  }

  get count(): number {
    return this.#document.numPages;
  }

  get scale(): number {
    const width = this.#first.getViewport({ scale: 1 }).width;
    return scaleOf(this.#zoom, width, pages.clientWidth - STAGE_PADDING_PX);
  }

  /** Sizes every page for the zoom (pages are assumed to share the first page's shape until drawn). */
  layout(): void {
    const { scale } = this;
    const fallback = this.#first.getViewport({ scale });
    for (const [index, canvas] of this.#canvases.entries()) {
      const drawnScale = this.#drawn.get(index);
      if (drawnScale === scale) continue;
      if (drawnScale === undefined) this.#size(canvas, fallback.width, fallback.height);
      this.#drawn.delete(index);
      canvas.setAttribute("aria-busy", "true");
    }
    // Pages in view are drawn again at the new scale.
    for (const canvas of this.#canvases) {
      this.#observer.unobserve(canvas);
      this.#observer.observe(canvas);
    }
    this.update();
  }

  zoomTo(zoom: Zoom): void {
    const page = this.#current;
    this.#zoom = zoom;
    this.layout();
    this.goTo(page);
  }

  zoomStep(direction: "in" | "out"): void {
    this.zoomTo(stepZoom(this.scale, direction));
  }

  goTo(index: number): void {
    const target = this.#canvases[Math.min(this.count - 1, Math.max(0, index))];
    if (target === undefined) return;
    pages.scrollTop = target.offsetTop - pages.offsetTop - STAGE_PADDING_PX / 2;
    this.update();
  }

  step(step: -1 | 1): void {
    this.goTo(this.#current + step);
  }

  /** The page in view, the buttons and the statuses. */
  update(): void {
    const tops = this.#canvases.map((canvas) => canvas.offsetTop - pages.offsetTop);
    this.#current = pageInView(tops, pages.scrollTop, pages.clientHeight);
    position.textContent = `Page ${String(this.#current + 1)} of ${String(this.count)}`;
    buttons.previous.disabled = this.#current <= 0;
    buttons.next.disabled = this.#current >= this.count - 1;
    zoomStatus.textContent =
      this.#zoom.kind === "width" ? `Fit · ${percent(this.scale)}` : percent(this.scale);
  }

  #size(canvas: HTMLCanvasElement, width: number, height: number): void {
    canvas.style.setProperty("--page-width", `${String(Math.floor(width))}px`);
    canvas.style.setProperty("--page-height", `${String(Math.floor(height))}px`);
  }

  async #draw(index: number): Promise<void> {
    const canvas = this.#canvases[index];
    const { scale } = this;
    if (canvas === undefined || this.#drawn.get(index) === scale) return;
    this.#drawn.set(index, scale);
    const page = await this.#document.getPage(index + 1);
    const viewport = page.getViewport({ scale });
    // Drawn at the screen's pixel density, shown at the page's CSS size.
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.floor(viewport.width * ratio);
    canvas.height = Math.floor(viewport.height * ratio);
    this.#size(canvas, viewport.width, viewport.height);
    try {
      await page.render({
        canvas,
        viewport,
        ...(ratio === 1 ? {} : { transform: [ratio, 0, 0, ratio, 0, 0] }),
      }).promise;
      if (this.#drawn.get(index) === scale) canvas.setAttribute("aria-busy", "false");
    } catch {
      this.#drawn.delete(index);
    }
  }
}

function bind(view: PdfView): void {
  buttons.previous.addEventListener("click", () => view.step(-1));
  buttons.next.addEventListener("click", () => view.step(1));
  buttons.zoomOut.addEventListener("click", () => view.zoomStep("out"));
  buttons.zoomIn.addEventListener("click", () => view.zoomStep("in"));
  buttons.fit.addEventListener("click", () => view.zoomTo(FIT_WIDTH));
  pages.addEventListener("scroll", () => view.update(), { passive: true });
  new ResizeObserver(() => view.layout()).observe(pages);
  window.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    const keys: Readonly<Record<string, () => void>> = {
      ArrowLeft: () => view.step(-1),
      ArrowRight: () => view.step(1),
      Home: () => view.goTo(0),
      End: () => view.goTo(view.count - 1),
      "+": () => view.zoomStep("in"),
      "=": () => view.zoomStep("in"),
      "-": () => view.zoomStep("out"),
      "0": () => view.zoomTo(FIT_WIDTH),
    };
    const action = keys[event.key];
    if (action === undefined) return;
    event.preventDefault();
    action();
  });
}

/** Shows why the document is not shown; `retry` offers Retry (it may work later). */
function fail(text: string, retry = false): void {
  position.textContent = "";
  notice.textContent = text;
  notice.hidden = false;
  buttons.retry.hidden = !retry;
}

async function open(page: FramePage, path: NonNullable<FramePage["file"]>["path"]): Promise<void> {
  try {
    // The worker code runs in the page: pdf.js uses it instead of starting a worker.
    (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = await import("pdfjs-dist/build/pdf.worker.mjs");
    const { url } = await page.fileUrl(path);
    const task = getDocument({
      url,
      ...pdfjsDataUrls(document.baseURI),
      // The page's CSP compiles no WebAssembly: pdf.js uses its JavaScript decoders right away.
      useWasm: false,
    });
    const pdf = await task.promise;
    const view = new PdfView(pdf, await pdf.getPage(1));
    bind(view);
    view.layout();
  } catch (error) {
    if (error instanceof PasswordException) {
      fail("This document is protected by a password, which this viewer cannot ask for.");
    } else if (error instanceof InvalidPDFException) {
      fail("This file could not be read as a PDF document.");
    } else {
      // fdash or the connection is gone (a restart, a dropped connection): Retry may help
      // (m6-plan item 16), rather than "Reading…" forever.
      fail("This document could not be read: fdash did not answer.", true);
    }
  }
}

async function start(): Promise<void> {
  const page = await connect(window);
  document.documentElement.lang = page.locale;
  const file = page.file;
  if (file === undefined || PDFJS_DATA_FILES === 0) {
    fail("No document to show.");
    return;
  }
  pages.setAttribute("aria-label", file.displayName);
  page.onFocus(() => pages.focus());
  buttons.retry.addEventListener("click", () => {
    buttons.retry.hidden = true;
    notice.hidden = true;
    position.textContent = "Reading…";
    void open(page, file.path);
  });
  pages.focus();
  await open(page, file.path);
}

void start();
