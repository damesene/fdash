// Shell page of the spike: reports the title bar geometry and drives a tab drag. Pointer capture
// keeps pointer events coming while the button is held, also outside the window; the release is
// reported with its screen point and the main process decides what the drop does.
const tab = document.getElementById("tab");
const strip = document.getElementById("strip");
const params = new URLSearchParams(location.search);
const mode = params.get("mode") ?? "main";
let drag;

function stripRect() {
  const rect = strip.getBoundingClientRect();
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
}

function geometry() {
  const overlay = navigator.windowControlsOverlay;
  const probe = getComputedStyle(document.getElementById("titlebar"));
  return {
    mode,
    overlayVisible: overlay?.visible ?? null,
    titlebarAreaRect: overlay ? overlay.getTitlebarAreaRect().toJSON() : null,
    header: { left: probe.left, width: probe.width, height: probe.height },
    strip: stripRect(),
    inner: { width: innerWidth, height: innerHeight },
  };
}

tab.addEventListener("pointerdown", (event) => {
  tab.setPointerCapture(event.pointerId);
  drag = { moves: 0, outside: 0, last: null };
  window.spike.send("drag-start", { screenX: event.screenX, screenY: event.screenY });
});
tab.addEventListener("pointermove", (event) => {
  if (!drag) return;
  drag.moves += 1;
  const inside =
    event.clientX >= 0 && event.clientY >= 0 && event.clientX < innerWidth && event.clientY < innerHeight;
  if (!inside) drag.outside += 1;
  drag.last = {
    screenX: event.screenX,
    screenY: event.screenY,
    clientX: event.clientX,
    clientY: event.clientY,
  };
});
tab.addEventListener("pointerup", (event) => {
  if (!drag) return;
  window.spike.send("drag-end", { ...drag, screenX: event.screenX, screenY: event.screenY });
  drag = undefined;
});
// Pointer events this window receives while no drag of its own runs (used to show that a window
// gets no events while another window holds the drag).
let foreignMoves = 0;
document.addEventListener("pointermove", () => {
  if (!drag) foreignMoves += 1;
});
window.spike.on("query", () => window.spike.send("report", { ...geometry(), foreignMoves }));
window.spike.on("hover", (data) => {
  strip.dataset.hover = data.over ? "yes" : "no";
  window.spike.send("hover-shown", data);
});
navigator.windowControlsOverlay?.addEventListener("geometrychange", () =>
  window.spike.send("geometry", geometry()),
);
window.spike.send("ready", geometry());
