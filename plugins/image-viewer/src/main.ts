import { openViewer, pageElement, viewerChrome } from "@fdash-app/plugin-sdk/web";
import { attachGestures } from "./gestures.ts";
import { RenditionStore } from "./rendition-store.ts";
import { sizeSettings } from "./sources.ts";
import { ImageViewer, type ViewerElements } from "./viewer.ts";
import { FIT, pinchZoom } from "./zoom.ts";

/**
 * The image viewer's page (brief 8.7): shows the image fdash opened it on, fitted to the window
 * or zoomed, and steps through the folder's other images. A placeholder shows at once, then a
 * rendition sized to the screen, the original only when zoom needs it (ADR-0034, viewer use).
 * fdash's keys (Escape, F3) and theme reach it through the SDK, as does the page shell (header,
 * status, note, Retry, focus).
 */

const element = <T extends HTMLElement>(id: string) => pageElement<T>(document, id);
const position = element<HTMLParagraphElement>("position");
const chrome = viewerChrome({
  status: position,
  notice: element<HTMLParagraphElement>("notice"),
  retry: element<HTMLButtonElement>("retry"),
});
const elements: ViewerElements = {
  stage: element("stage"),
  picture: element("picture"),
  image: element("image"),
  placeholder: element("placeholder"),
  position,
  zoomStatus: element("zoom"),
  previous: element("previous"),
  next: element("next"),
};
const buttons = {
  zoomOut: element<HTMLButtonElement>("zoom-out"),
  fit: element<HTMLButtonElement>("fit"),
  actual: element<HTMLButtonElement>("actual"),
  zoomIn: element<HTMLButtonElement>("zoom-in"),
};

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
  const { stage } = elements;
  elements.previous.addEventListener("click", () => void viewer.step(-1));
  elements.next.addEventListener("click", () => void viewer.step(1));
  buttons.zoomOut.addEventListener("click", () => viewer.zoomStep("out"));
  buttons.zoomIn.addEventListener("click", () => viewer.zoomStep("in"));
  buttons.fit.addEventListener("click", () => viewer.zoomTo(FIT));
  buttons.actual.addEventListener("click", () => viewer.zoomTo({ kind: "scale", scale: 1 }));
  chrome.onRetry(() => void viewer.show());
  // A double click switches between fitted and the image's own size.
  stage.addEventListener("dblclick", () => viewer.zoomTo(viewer.fitted ? { kind: "scale", scale: 1 } : FIT));
}

/** Renditions are read as bytes (cancellable) and drawn from object URLs. */
const store = new RenditionStore({
  fetch: async (url, signal) => {
    const response = await fetch(url, { credentials: "omit", signal });
    if (!response.ok) throw new Error(`The rendition answered ${String(response.status)}`);
    return response.blob();
  },
  createObjectUrl: (blob) => URL.createObjectURL(blob),
  revokeObjectUrl: (url) => URL.revokeObjectURL(url),
});

async function start(): Promise<void> {
  const { stage } = elements;
  const opened = await openViewer(window, { region: stage, chrome, noFile: "No image to show." });
  if (opened === undefined) return;
  const settings = sizeSettings(await opened.page.settings(), opened.page.device);
  const viewer = new ImageViewer(opened.page, opened.file, { elements, chrome }, store, settings);
  opened.page.onContext(({ settings: now, device }) => {
    if (now !== undefined) viewer.setSizes(sizeSettings(now, device));
  });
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
  window.addEventListener("pagehide", () => store.clear());
  await viewer.show();
  await viewer.loadSiblings();
}

void start();
