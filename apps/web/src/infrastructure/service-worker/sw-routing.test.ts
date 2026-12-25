import { describe, expect, it } from "vitest";
import {
  chooseStrategy,
  isShareExpired,
  manifestIconPaths,
  obsoleteCaches,
  parseShareEntry,
  precacheList,
  SHARE_MAX_AGE_MS,
  shareEntryPath,
  shareIdOf,
  shareLandingUrl,
  shareTargetRoute,
  shellCacheName,
  stalePrecacheEntries,
  withoutShare,
} from "./sw-routing.ts";

const ORIGIN = "https://files.example";
const SHARE = { path: "/share-target", filesField: "files" };
const get = (path: string, mode = "cors") => ({ method: "GET", url: `${ORIGIN}${path}`, mode });

describe("service worker routing (brief 11.9)", () => {
  it("serves page loads network first, with the cached shell only as the offline fallback", () => {
    expect(chooseStrategy(get("/", "navigate"), ORIGIN, SHARE)).toBe("navigation");
    expect(chooseStrategy(get("/media/Movies?x=1", "navigate"), ORIGIN, SHARE)).toBe("navigation");
    // Offline the whole app would open in the window of one tab.
    expect(chooseStrategy(get("/window.html", "navigate"), ORIGIN, SHARE)).toBe("passThrough");
  });

  it("never intercepts the API, its WebSocket, downloads or other origins", () => {
    expect(chooseStrategy(get("/api/v1/roots"), ORIGIN, SHARE)).toBe("passThrough");
    expect(chooseStrategy(get("/api"), ORIGIN, SHARE)).toBe("passThrough");
    expect(chooseStrategy(get("/api/v1/events", "websocket"), ORIGIN, SHARE)).toBe("passThrough");
    // A download is a navigation to the API; it must reach the server untouched.
    expect(chooseStrategy(get("/api/v1/content?path=a", "navigate"), ORIGIN, SHARE)).toBe("passThrough");
    expect(
      chooseStrategy({ method: "POST", url: `${ORIGIN}/api/v1/upload`, mode: "cors" }, ORIGIN, SHARE),
    ).toBe("passThrough");
    const elsewhere = { method: "GET", url: "https://cdn.example/assets/app.js", mode: "cors" };
    expect(chooseStrategy(elsewhere, ORIGIN, SHARE)).toBe("passThrough");
  });

  it("serves hashed assets cache first and other app files network first", () => {
    expect(chooseStrategy(get("/assets/index-B_QX_9ea.js"), ORIGIN, SHARE)).toBe("cacheFirst");
    expect(chooseStrategy(get("/manifest.webmanifest"), ORIGIN, SHARE)).toBe("networkFirst");
    expect(chooseStrategy(get("/icons/icon-192.png"), ORIGIN, SHARE)).toBe("networkFirst");
    expect(chooseStrategy(get("/sw.js"), ORIGIN, SHARE)).toBe("passThrough");
  });

  it("receives shared files only as a POST to the share target", () => {
    const post = (path: string) => ({ method: "POST", url: `${ORIGIN}${path}`, mode: "navigate" });
    expect(chooseStrategy(post("/share-target"), ORIGIN, SHARE)).toBe("shareTarget");
    expect(chooseStrategy(post("/share-target/x"), ORIGIN, SHARE)).toBe("passThrough");
    expect(chooseStrategy(get("/share-target", "navigate"), ORIGIN, SHARE)).toBe("navigation");
    expect(chooseStrategy({ method: "PUT", url: `${ORIGIN}/x`, mode: "cors" }, ORIGIN, SHARE)).toBe(
      "passThrough",
    );
    // Built without a share target (the module is off), the worker receives nothing.
    expect(chooseStrategy(post("/share-target"), ORIGIN, null)).toBe("passThrough");
  });

  it("takes the share route from the manifest's share target, and none from anything else", () => {
    const target = (overrides: Record<string, unknown> = {}) => ({
      share_target: {
        action: "/share-target",
        method: "POST",
        enctype: "multipart/form-data",
        params: { files: [{ name: "files", accept: ["*/*"] }] },
        ...overrides,
      },
    });
    expect(shareTargetRoute(target())).toEqual({ path: "/share-target", filesField: "files" });
    expect(shareTargetRoute({ name: "fdash" })).toBeNull();
    expect(shareTargetRoute(target({ method: "GET" }))).toBeNull();
    expect(shareTargetRoute(target({ enctype: "application/x-www-form-urlencoded" }))).toBeNull();
    expect(shareTargetRoute(target({ action: "https://elsewhere.example/share" }))).toBeNull();
    expect(shareTargetRoute(target({ action: "//elsewhere.example/share" }))).toBeNull();
    expect(shareTargetRoute(target({ params: { title: "t" } }))).toBeNull();
    expect(shareTargetRoute(target({ params: { files: [{ name: "" }] } }))).toBeNull();
  });

  it("names shell caches after the build and removes only other builds' shell caches", () => {
    expect(shellCacheName("1.2.3")).toBe("fdash-shell-1.2.3");
    expect(
      obsoleteCaches(["fdash-shell-1.2.2", "fdash-shell-1.2.3", "fdash-share", "other"], "1.2.3"),
    ).toEqual(["fdash-shell-1.2.2"]);
  });

  it("precaches the shell page once with the build's files and prunes what the build no longer has", () => {
    expect(precacheList(["/assets/a.js", "/index.html", "/assets/a.js"], ["/icons/a.png"])).toEqual([
      "/index.html",
      "/assets/a.js",
      "/manifest.webmanifest",
      "/icons/a.png",
    ]);
    const precache = precacheList(["/assets/new.js"]);
    expect(
      stalePrecacheEntries(
        [`${ORIGIN}/index.html`, `${ORIGIN}/assets/old.js`, `${ORIGIN}/assets/new.js`],
        precache,
      ),
    ).toEqual([`${ORIGIN}/assets/old.js`]);
  });

  it("precaches the manifest's own icons only", () => {
    const manifest = {
      icons: [
        { src: "/icons/icon-192.png" },
        { src: "icons/relative.svg" },
        { src: "https://cdn.example/icon.png" },
        { sizes: "any" },
        "nonsense",
      ],
    };
    expect(manifestIconPaths(manifest, ORIGIN)).toEqual(["/icons/icon-192.png", "/icons/relative.svg"]);
    expect(manifestIconPaths({ icons: "x" }, ORIGIN)).toEqual([]);
    expect(manifestIconPaths(null, ORIGIN)).toEqual([]);
  });

  it("keys shared files by share and position, and reads the keys back", () => {
    const id = "a b/c";
    const key = `${ORIGIN}${shareEntryPath(id, 3)}`;
    expect(parseShareEntry(key)).toEqual({ id, index: 3 });
    expect(parseShareEntry(`${ORIGIN}/__fdash-share/x/1/2`)).toBeNull();
    expect(parseShareEntry(`${ORIGIN}/__fdash-share/x/one`)).toBeNull();
    expect(parseShareEntry(`${ORIGIN}/__fdash-share/%E0%A4%A/1`)).toBeNull();
    expect(parseShareEntry(`${ORIGIN}/index.html`)).toBeNull();
  });

  it("opens the app on the share and removes the parameter afterwards", () => {
    const landing = `${ORIGIN}${shareLandingUrl("id&1")}`;
    expect(shareIdOf(landing)).toBe("id&1");
    expect(shareIdOf(`${ORIGIN}/?share=`)).toBeNull();
    expect(shareIdOf(`${ORIGIN}/media`)).toBeNull();
    expect(withoutShare(`${ORIGIN}/media?share=1&x=2#h`)).toBe("/media?x=2#h");
    expect(withoutShare(`${ORIGIN}/?share=1`)).toBe("/");
    // The folder address keeps its own encoding (a serialiser would write %2F and +).
    expect(withoutShare(`${ORIGIN}/?path=/work/a%20b&share=1`)).toBe("/?path=/work/a%20b");
  });

  it("drops shares the app never took after a day", () => {
    const now = 10 * SHARE_MAX_AGE_MS;
    expect(isShareExpired(String(now - 1000), now)).toBe(false);
    expect(isShareExpired(String(now - SHARE_MAX_AGE_MS - 1), now)).toBe(true);
    expect(isShareExpired(null, now)).toBe(true);
    expect(isShareExpired("garbage", now)).toBe(true);
  });
});
