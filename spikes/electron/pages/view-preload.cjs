// Preload of the plugin page's WebContentsView. A plugin page is a top-level document here, not
// an iframe, so `window.parent === window` and its frame-protocol posts land on itself. The
// preload's isolated world sees those posts and forwards them to the main process, which is how a
// desktop frame channel would carry frame protocol 2 (the page and the SDK stay unchanged).
const { ipcRenderer } = require("electron");

window.addEventListener("message", (event) => {
  if (event.source !== window) return;
  ipcRenderer.send("view:frame-message", event.data);
});
window.addEventListener("resize", () => {
  ipcRenderer.send("view:resize", { width: window.innerWidth, height: window.innerHeight });
});
