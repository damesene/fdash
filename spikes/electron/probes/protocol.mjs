// Q1 probe: with an IPC transport there is no localhost port, so the URLs fdash hands to pages
// (plugin page files, capability URLs, renditions, downloads) need a custom scheme. Checks that a
// privileged `fdash:` scheme served by `protocol.handle` keeps what the HTTP server gives today:
// the plugin page CSP sandbox (opaque origin), `script-src 'self'`, CORS from the opaque origin,
// Range requests (206) and a streamed body of 64 MiB that never sits in memory whole.
// Run: xvfb-run -a ../node_modules/.bin/electron --no-sandbox protocol.mjs
import { app, BrowserWindow, protocol } from "electron";

protocol.registerSchemesAsPrivileged([
  {
    scheme: "fdash",
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
]);

const PAGE_CSP = "sandbox allow-scripts; default-src 'none'; script-src 'self'; connect-src fdash:";
const SIZE = 64 * 1024 * 1024;
const PAGE = `<!doctype html><html><head><script src="page.js"></script></head><body>page</body></html>`;
const SCRIPT = `
(async () => {
  const out = { origin: self.origin };
  try { localStorage.length; out.storage = "allowed"; } catch (e) { out.storage = e.name; }
  const ranged = await fetch("fdash://core/cap/big.bin", { headers: { Range: "bytes=100-199" } });
  out.range = { status: ranged.status, bytes: (await ranged.arrayBuffer()).byteLength, contentRange: ranged.headers.get("content-range") };
  const t = performance.now();
  const whole = await fetch("fdash://core/cap/big.bin");
  let total = 0;
  const reader = whole.body.getReader();
  for (;;) { const { done, value } = await reader.read(); if (done) break; total += value.byteLength; }
  out.stream = { bytes: total, ms: Math.round(performance.now() - t) };
  document.title = JSON.stringify(out);
})().catch((e) => { document.title = JSON.stringify({ error: String(e) }); });`;

function bigBody(start, end) {
  let offset = start;
  return new ReadableStream({
    pull(controller) {
      if (offset > end) return controller.close();
      const n = Math.min(1 << 20, end - offset + 1);
      controller.enqueue(new Uint8Array(n).fill(offset & 0xff));
      offset += n;
    },
  });
}

app.whenReady().then(async () => {
  protocol.handle("fdash", (request) => {
    const url = new URL(request.url);
    if (url.pathname === "/plugins/demo/page.html")
      return new Response(PAGE, {
        headers: { "content-type": "text/html", "content-security-policy": PAGE_CSP },
      });
    if (url.pathname === "/plugins/demo/page.js")
      return new Response(SCRIPT, {
        headers: { "content-type": "text/javascript", "content-security-policy": PAGE_CSP },
      });
    if (url.pathname === "/cap/big.bin") {
      const cors = { "access-control-allow-origin": "*", "access-control-expose-headers": "content-range" };
      const range = /bytes=(\d+)-(\d+)/.exec(request.headers.get("range") ?? "");
      if (range) {
        const [start, end] = [Number(range[1]), Number(range[2])];
        return new Response(bigBody(start, end), {
          status: 206,
          headers: {
            ...cors,
            "content-range": `bytes ${start}-${end}/${SIZE}`,
            "content-length": String(end - start + 1),
          },
        });
      }
      return new Response(bigBody(0, SIZE - 1), { headers: { ...cors, "content-length": String(SIZE) } });
    }
    return new Response("not found", { status: 404 });
  });
  const win = new BrowserWindow({ show: true });
  await win.loadURL("fdash://core/plugins/demo/page.html");
  const started = Date.now();
  while (!win.getTitle().startsWith("{") && Date.now() - started < 20_000)
    await new Promise((r) => setTimeout(r, 50));
  console.log(
    JSON.stringify(
      { result: JSON.parse(win.getTitle()), mainRssMb: Math.round(process.memoryUsage().rss / 1048576) },
      null,
      2,
    ),
  );
  app.quit();
});
