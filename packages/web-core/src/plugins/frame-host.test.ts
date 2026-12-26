import type { HostToFrame } from "@fdash-app/contracts";
import { describe, expect, it, vi } from "vitest";
import type { FrameCalls } from "./frame-calls.ts";
import { FrameHost } from "./frame-host.ts";

const PATH = { rootId: "media", segments: ["a.txt"] };
const TOKEN = "page-token-0123456789abcdef";
/** Another file than the one the viewer opened on (whose URL the host asked for at its start). */
const OTHER = { rootId: "media", segments: ["b.txt"] };

const RENDITION = {
  url: "https://files/api/v1/fs/rendition?token=r",
  edge: 2048,
  pixelSize: { width: 4000, height: 3000 },
  placeholder: { format: "thumbhash", value: "1QcSHQRnh493V4dIh4eXh1h4kJUI" },
};

/** A rendition answer without the source's size (a file fdash made no rendition of yet). */
const UNSIZED = {
  url: RENDITION.url,
  edge: RENDITION.edge,
  placeholder: RENDITION.placeholder,
};

/** A desktop viewer's frame: its longer edge 1920 at ratio 1. */
const DESKTOP = { width: 1920, height: 1080, devicePixelRatio: 1 };

/** Where the page is, as it stays in most tests. */
const HERE = { device: "computer", shown: true } as const;

function setup(
  readsFiles = true,
  slot: "viewer" | "tab" = "viewer",
  renditionFrame?: { width: number; height: number; devicePixelRatio: number },
  rendition: unknown = RENDITION,
  usesSettings = false,
  runsTasks = false,
  device: "phone" | "computer" = "computer",
) {
  const posted: HostToFrame[] = [];
  const keys: string[] = [];
  const called: string[] = [];
  const edges: number[] = [];
  const facts: boolean[] = [];
  let left = 0;
  const answer = (name: string, value: unknown) => async () => {
    called.push(name);
    return { ok: true as const, value };
  };
  const calls: FrameCalls = {
    listDirectory: answer("listDirectory", { entries: [], complete: true }),
    stat: answer("stat", { bogus: true }),
    fileUrl: answer("fileUrl", { url: "https://files/api/v1/fs/cap?token=a.b", expiresInSeconds: 3600 }),
    textUrl: answer("textUrl", { url: "https://files/api/v1/fs/text?token=a.b", expiresInSeconds: 3600 }),
    invokeCommand: answer("invokeCommand", null),
    openPath: answer("openPath", null),
    showMessage: answer("showMessage", null),
    showing: answer("showing", null),
    settings: answer("settings", { size: "auto" }),
    saveSettings: answer("saveSettings", { size: "small" }),
    saveState: answer("saveState", null),
    startTask: answer("startTask", { jobId: "job-1" }),
    cancelTask: answer("cancelTask", null),
    findJob: async (jobId) => {
      called.push(`findJob ${jobId}`);
      return "gone";
    },
    data: {
      get: answer("data.get", { value: 1 }),
      set: answer("data.set", null),
      delete: answer("data.delete", null),
      list: answer("data.list", { keys: ["a"] }),
    },
    rendition: async (_path, edge, withFacts) => {
      called.push("rendition");
      edges.push(edge);
      facts.push(withFacts === true);
      // The core's bucket: the smallest of 1024 and 2048 at least as large (the RENDITION's size).
      return {
        ok: true as const,
        value: edge <= 1024 ? { ...(rendition as object), edge: 1024 } : rendition,
      };
    },
  };
  const host = new FrameHost({
    token: TOKEN,
    start: {
      pluginId: "text-viewer",
      slot,
      theme: { "--fd-bg": "#fff" },
      locale: "en",
      appKeys: ["Escape", "F3"],
      ...HERE,
      device,
      file: { path: PATH, displayName: "a.txt", size: 5 },
    },
    readsFiles,
    ...(renditionFrame === undefined ? {} : { renditionFrame }),
    usesSettings,
    runsTasks,
    calls,
    post: (message) => posted.push(message),
    onKey: (chord) => keys.push(chord),
    onFocusLeave: () => {
      left += 1;
    },
  });
  // The content URL a viewer asks for at its start (m6-plan item 17), apart from the page's calls.
  const prefetched = called.splice(0);
  // A call answers after a few promise turns (validation, the call, the result check).
  const settle = async () => {
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
  };
  /** The page says `ready`; its `init` is taken out of `posted`. */
  const ready = () => {
    host.receive({ type: "ready", protocolVersion: 2 });
    posted.length = 0;
  };
  return { host, calls, posted, keys, called, edges, facts, prefetched, settle, ready, left: () => left };
}

describe("FrameHost", () => {
  it("answers ready with init: theme, file and the app's keys", () => {
    const { host, posted } = setup();
    expect(host.started).toBe(false);
    host.receive({ type: "ready", protocolVersion: 2 });
    expect(host.started).toBe(true);
    expect(posted).toEqual([
      {
        type: "init",
        protocolVersion: 2,
        token: TOKEN,
        pluginId: "text-viewer",
        slot: "viewer",
        theme: { "--fd-bg": "#fff" },
        locale: "en",
        appKeys: ["Escape", "F3"],
        ...HERE,
        file: { path: PATH, displayName: "a.txt", size: 5 },
        capabilities: [
          "frame.viewer.showing",
          "frame.renditions",
          "frame.settings",
          "frame.settings.set",
          "frame.text",
          "frame.state",
          "frame.tasks",
          "frame.kv",
        ],
      },
    ]);
    host.theme({ "--fd-bg": "#000" });
    host.focusEntered();
    expect(posted.slice(1)).toEqual([
      { type: "theme", theme: { "--fd-bg": "#000" } },
      { type: "focus.enter" },
    ]);
  });

  it("asks for the viewer's content URL at once and sends it in init when it came by ready", async () => {
    const { host, posted, called, prefetched, settle } = setup();
    expect(prefetched).toEqual(["fileUrl"]);
    await settle();
    host.receive({ type: "ready", protocolVersion: 2 });
    expect(posted[0]).toMatchObject({
      type: "init",
      fileUrl: { url: "https://files/api/v1/fs/cap?token=a.b", expiresInSeconds: 3600 },
    });
    // Used once: the page's own call for a new URL reaches the core.
    posted.length = 0;
    host.receive({ type: "rpc.call", token: TOKEN, id: 1, method: "file.url", params: { path: PATH } });
    await settle();
    expect(called).toEqual(["fileUrl"]);
    expect(posted).toMatchObject([{ type: "rpc.result", id: 1 }]);
  });

  it("answers the page's first file.url from the content URL still on its way, without asking again", async () => {
    const { host, posted, called, settle, ready } = setup();
    ready();
    host.receive({
      type: "rpc.call",
      token: TOKEN,
      id: 2,
      method: "file.url",
      params: { path: OTHER },
    });
    host.receive({ type: "rpc.call", token: TOKEN, id: 3, method: "file.url", params: { path: PATH } });
    await settle();
    // Another file is asked for; the opened one comes from the request made at the start.
    expect(called).toEqual(["fileUrl"]);
    expect(posted.map((message) => message.type === "rpc.result" && message.id).sort()).toEqual([2, 3]);
  });

  it("asks for the viewer's rendition at the frame's size while it loads and sends it in init", async () => {
    const { host, posted, called, prefetched, settle } = setup(true, "viewer", DESKTOP, UNSIZED);
    expect(prefetched).toEqual(["fileUrl", "rendition"]);
    await settle();
    host.receive({ type: "ready", protocolVersion: 2 });
    expect(posted[0]).toMatchObject({ type: "init", rendition: UNSIZED });
    // Used once: the page's own call reaches the core.
    posted.length = 0;
    host.receive({
      type: "rpc.call",
      token: TOKEN,
      id: 1,
      method: "rendition.url",
      params: { path: PATH, edge: 1000 },
    });
    await settle();
    expect(called).toEqual(["rendition"]);
    expect(posted).toEqual([{ type: "rpc.result", id: 1, result: { ...UNSIZED, edge: 1024 } }]);
  });

  it("answers the page's first rendition.url from the prefetch when its size covers the ask", async () => {
    const covered = setup(true, "viewer", DESKTOP, UNSIZED);
    covered.ready();
    const ask = (edge: number) => ({
      type: "rpc.call",
      token: TOKEN,
      id: edge,
      method: "rendition.url",
      params: { path: PATH, edge },
    });
    covered.host.receive(ask(1500));
    await covered.settle();
    expect(covered.called).toEqual([]);
    expect(covered.posted).toEqual([{ type: "rpc.result", id: 1500, result: UNSIZED }]);

    // Asked larger than the prefetched size (a 4K screen's stage): the core is asked.
    const larger = setup(true, "viewer", DESKTOP, UNSIZED);
    larger.ready();
    larger.host.receive(ask(3000));
    await larger.settle();
    expect(larger.called).toEqual(["rendition"]);
  });

  it("fits the first rendition to the source when fdash knows its size (ADR-0034, viewer use)", async () => {
    // A 4:3 photo in a 1280 x 720 desktop frame is drawn 960 x 720: 1024, not 2048.
    const desktop = setup(true, "viewer", { width: 1280, height: 720, devicePixelRatio: 1 });
    await desktop.settle();
    desktop.host.receive({ type: "ready", protocolVersion: 2 });
    expect(desktop.edges).toEqual([1280, 960]);
    // The first ask has the core make the placeholder and size when no thumbnail brought them.
    expect(desktop.facts).toEqual([true, false]);
    expect(desktop.posted[0]).toMatchObject({ type: "init", rendition: { ...RENDITION, edge: 1024 } });
    // On a phone it asks 1024 at most, landscape or portrait, whatever its pixel ratio.
    const phone = { width: 412, height: 839, devicePixelRatio: 2.625 };
    for (const pixelSize of [
      { width: 4000, height: 3000 },
      { width: 3000, height: 4000 },
    ]) {
      const page = setup(true, "viewer", phone, { ...RENDITION, pixelSize }, false, false, "phone");
      await page.settle();
      expect(page.edges).toEqual([1024]);
    }
    // A panel of the same size on a computer gets what it draws.
    const panel = setup(true, "viewer", phone, { ...RENDITION, pixelSize: { width: 3000, height: 4000 } });
    await panel.settle();
    expect(panel.edges[0]).toBe(1678);
  });

  it("asks for no rendition unless the plugin uses frame.renditions, and none without file access", async () => {
    expect(setup(true, "viewer").prefetched).toEqual(["fileUrl"]);
    expect(setup(true, "tab", DESKTOP).prefetched).toEqual([]);
    const { host, posted, called, settle, ready } = setup(false, "viewer", DESKTOP);
    ready();
    host.receive({
      type: "rpc.call",
      token: TOKEN,
      id: 4,
      method: "rendition.url",
      params: { path: PATH, edge: 1000 },
    });
    await settle();
    expect(called).toEqual([]);
    expect(posted).toMatchObject([{ type: "rpc.error", id: 4, error: { code: "PERMISSION_DENIED" } }]);
  });

  it("reads the plugin's settings while the page loads and answers settings.get with them once", async () => {
    const page = setup(false, "viewer", undefined, RENDITION, true);
    expect(page.prefetched).toEqual(["settings"]);
    page.ready();
    const ask = (id: number) => ({ type: "rpc.call", token: TOKEN, id, method: "settings.get", params: {} });
    page.host.receive(ask(1));
    await page.settle();
    expect(page.called).toEqual([]);
    expect(page.posted).toEqual([{ type: "rpc.result", id: 1, result: { size: "auto" } }]);
    // A later call reads them again; a page without the prefetch asks when it calls.
    page.host.receive(ask(2));
    await page.settle();
    expect(page.called).toEqual(["settings"]);
  });

  it("asks for no content URL for a page that may not read files or is not a viewer", () => {
    expect(setup(false).prefetched).toEqual([]);
    expect(setup(true, "tab").prefetched).toEqual([]);
  });

  it("drops messages that are not frame messages", () => {
    const { host, posted } = setup();
    for (const junk of [
      null,
      "ready",
      { type: "ready", protocolVersion: 1 },
      { type: "rpc.call", token: TOKEN, id: -1 },
    ]) {
      host.receive(junk);
    }
    expect(posted).toEqual([]);
    expect(host.started).toBe(false);
  });

  it("runs a valid call and answers its validated result", async () => {
    const { host, posted, called, settle, ready } = setup();
    ready();
    host.receive({ type: "rpc.call", token: TOKEN, id: 7, method: "file.url", params: { path: OTHER } });
    await settle();
    expect(called).toEqual(["fileUrl"]);
    expect(posted).toEqual([
      {
        type: "rpc.result",
        id: 7,
        result: { url: "https://files/api/v1/fs/cap?token=a.b", expiresInSeconds: 3600 },
      },
    ]);
  });

  it("refuses invalid params, invalid results, file calls without permission and other plugins' commands", async () => {
    const strict = setup();
    strict.ready();
    strict.host.receive({ type: "rpc.call", token: TOKEN, id: 1, method: "stat", params: { path: "a.txt" } });
    strict.host.receive({ type: "rpc.call", token: TOKEN, id: 2, method: "stat", params: { path: PATH } });
    strict.host.receive({
      type: "rpc.call",
      token: TOKEN,
      id: 3,
      method: "invokeCommand",
      params: { commandId: "other.run" },
    });
    await strict.settle();
    const errors = strict.posted.flatMap((message) =>
      message.type === "rpc.error" ? [[message.id, message.error.code] as const] : [],
    );
    expect([...errors].sort((a, b) => a[0] - b[0])).toEqual([
      [1, "VALIDATION_ERROR"],
      [2, "PROTOCOL_ERROR"],
      [3, "PERMISSION_DENIED"],
    ]);
    expect(strict.called).toEqual(["stat"]);
    const blind = setup(false);
    blind.ready();
    blind.host.receive({
      type: "rpc.call",
      token: TOKEN,
      id: 4,
      method: "listDirectory",
      params: { path: PATH },
    });
    blind.host.receive({
      type: "rpc.call",
      token: TOKEN,
      id: 5,
      method: "showMessage",
      params: { level: "info", text: "Hi" },
    });
    await blind.settle();
    expect(blind.called).toEqual(["showMessage"]);
    expect(blind.posted).toEqual([
      {
        type: "rpc.error",
        id: 4,
        error: { code: "PERMISSION_DENIED", message: "This plugin may not read files" },
      },
      { type: "rpc.result", id: 5, result: null },
    ]);
  });

  it("tells an open page the whole context when a part of it changed, and takes the new keys", async () => {
    const { host, posted, keys, ready, settle } = setup(true, "viewer", undefined, RENDITION, true);
    ready();
    const context = { locale: "cs", appKeys: ["F4"], ...HERE };
    // The app does not know the settings: they are read, so the page still hears all of it.
    host.contextChanged(context);
    await settle();
    host.contextChanged({ ...context, settings: { size: "large" } });
    const told = { type: "context.changed", locale: "cs", appKeys: ["F4"], ...HERE };
    expect(posted).toEqual([
      { ...told, settings: { size: "auto" } },
      { ...told, settings: { size: "large" } },
    ]);
    for (const code of ["F3", "F4"]) {
      host.receive({ type: "key", token: TOKEN, code, ctrl: false, alt: false, shift: false, meta: false });
    }
    expect(keys).toEqual(["F4"]);
  });

  it("tells only the newest context, and no settings to a page that does not use them", async () => {
    const using = setup(true, "viewer", undefined, RENDITION, true);
    using.ready();
    using.host.contextChanged({ locale: "cs", appKeys: ["F4"], ...HERE });
    using.host.contextChanged({ locale: "de", appKeys: ["F4"], ...HERE, settings: { size: "large" } });
    await using.settle();
    expect(using.posted).toEqual([
      { type: "context.changed", locale: "de", appKeys: ["F4"], ...HERE, settings: { size: "large" } },
    ]);
    const other = setup();
    other.ready();
    other.host.contextChanged({ locale: "cs", appKeys: ["F4"], ...HERE, settings: { size: "large" } });
    await other.settle();
    expect(other.posted).toEqual([{ type: "context.changed", locale: "cs", appKeys: ["F4"], ...HERE }]);
  });

  it("tells the page its device and whether it is shown, at the start and when that changes", () => {
    const { host, posted } = setup();
    host.receive({ type: "ready", protocolVersion: 2 });
    expect(posted.splice(0)[0]).toMatchObject({ type: "init", ...HERE });
    const context = { locale: "en", appKeys: ["Escape", "F3"], device: "phone", shown: false } as const;
    host.contextChanged(context);
    // The page knows this already.
    host.contextChanged({ ...context });
    expect(posted).toEqual([{ type: "context.changed", ...context }]);
  });

  it("saves settings for the page and answers all of them, which it is not told again", async () => {
    const page = setup(true, "viewer", undefined, RENDITION, true);
    page.ready();
    const params = { values: { size: "small" } };
    page.host.receive({ type: "rpc.call", token: TOKEN, id: 1, method: "settings.set", params });
    await page.settle();
    expect(page.called).toEqual(["saveSettings"]);
    expect(page.posted.splice(0)).toEqual([{ type: "rpc.result", id: 1, result: { size: "small" } }]);
    const context = { locale: "en", appKeys: ["Escape", "F3"], ...HERE };
    page.host.contextChanged({ ...context, settings: { size: "small" } });
    await page.settle();
    expect(page.posted).toEqual([]);
    page.host.contextChanged({ ...context, settings: { size: "large" } });
    await page.settle();
    expect(page.posted).toMatchObject([{ type: "context.changed", settings: { size: "large" } }]);
  });

  it("answers a page's first question with the settings that came while it loaded", async () => {
    const page = setup(true, "viewer", undefined, RENDITION, true);
    page.host.contextChanged({ locale: "en", appKeys: [], ...HERE, settings: { size: "large" } });
    page.ready();
    page.host.receive({ type: "rpc.call", token: TOKEN, id: 1, method: "settings.get", params: {} });
    await page.settle();
    expect(page.called).toEqual([]);
    expect(page.posted).toEqual([{ type: "rpc.result", id: 1, result: { size: "large" } }]);
  });

  it("starts a page with what changed while it loaded", () => {
    const { host, posted } = setup();
    host.contextChanged({ locale: "cs", appKeys: ["F4"], ...HERE });
    expect(posted).toEqual([]);
    host.receive({ type: "ready", protocolVersion: 2 });
    expect(posted[0]).toMatchObject({ type: "init", locale: "cs", appKeys: ["F4"] });
  });

  it("forwards only the keys the app announced, and hands focus back", () => {
    const { host, keys, left, ready } = setup();
    ready();
    const key = (code: string, shift = false) => ({
      type: "key",
      token: TOKEN,
      code,
      ctrl: false,
      alt: false,
      shift,
      meta: false,
    });
    host.receive(key("Escape"));
    host.receive(key("F3"));
    host.receive(key("F3", true));
    host.receive(key("KeyA"));
    expect(keys).toEqual(["Escape", "F3"]);
    host.receive({ type: "focus.leave", token: TOKEN });
    expect(left()).toBe(1);
  });

  it("takes viewer.showing only from a viewer and only for a file of the folder it was opened in", async () => {
    const { host, posted, called, settle } = setup();
    host.receive({ type: "ready", protocolVersion: 2 });
    const call = (id: number, path: unknown) =>
      host.receive({ type: "rpc.call", token: TOKEN, id, method: "viewer.showing", params: { path } });
    call(1, { rootId: "media", segments: ["b.txt"] });
    call(2, { rootId: "media", segments: ["sub", "c.txt"] });
    call(3, { rootId: "other", segments: ["b.txt"] });
    call(4, { rootId: "media", segments: [] });
    call(5, { rootId: "media", segments: ["b.txt"], extra: true });
    await settle();
    expect(called).toEqual(["showing"]);
    const byId = (message: HostToFrame) => ("id" in message ? message.id : -1);
    expect(posted.slice(1).sort((a, b) => byId(a) - byId(b))).toEqual([
      { type: "rpc.result", id: 1, result: null },
      ...[2, 3, 4].map((id) => ({
        type: "rpc.error",
        id,
        error: {
          code: "PERMISSION_DENIED",
          message: "A viewer shows only files of the folder it was opened in",
        },
      })),
      {
        type: "rpc.error",
        id: 5,
        error: { code: "VALIDATION_ERROR", message: "Invalid params of viewer.showing" },
      },
    ]);

    const panel = setup(true, "tab");
    panel.host.receive({ type: "ready", protocolVersion: 2 });
    panel.host.receive({
      type: "rpc.call",
      token: TOKEN,
      id: 1,
      method: "viewer.showing",
      params: { path: OTHER },
    });
    await panel.settle();
    expect(panel.called).toEqual([]);
    expect(panel.posted.at(-1)).toMatchObject({ type: "rpc.error", error: { code: "PERMISSION_DENIED" } });
  });

  // The contract promises only what fdash does (M5-8): no arguments, `null` once the command is taken.
  it("runs the plugin's own command without arguments and answers null", async () => {
    const { host, posted, called, settle, ready } = setup();
    ready();
    host.receive({
      type: "rpc.call",
      token: TOKEN,
      id: 1,
      method: "invokeCommand",
      params: { commandId: "text-viewer.wrap" },
    });
    host.receive({
      type: "rpc.call",
      token: TOKEN,
      id: 2,
      method: "invokeCommand",
      params: { commandId: "text-viewer.wrap", args: { lines: 2 } },
    });
    await settle();
    expect(called).toEqual(["invokeCommand"]);
    expect(posted).toContainEqual({ type: "rpc.result", id: 1, result: null });
    expect(posted).toContainEqual({
      type: "rpc.error",
      id: 2,
      error: { code: "VALIDATION_ERROR", message: "Invalid params of invokeCommand" },
    });
    expect(posted).toHaveLength(2);
  });

  it("takes nothing but ready before ready", async () => {
    const { host, posted, called, keys, settle } = setup();
    host.receive({ type: "rpc.call", token: TOKEN, id: 1, method: "file.url", params: { path: PATH } });
    host.receive({
      type: "key",
      token: TOKEN,
      code: "Escape",
      ctrl: false,
      alt: false,
      shift: false,
      meta: false,
    });
    await settle();
    expect(called).toEqual([]);
    expect(keys).toEqual([]);
    expect(posted).toEqual([]);
  });

  // A frame that navigated (a link in user content) keeps its window object: the new document must
  // not inherit the plugin's calls (M5-7).
  it("closes on a second ready and answers nothing more", async () => {
    const { host, posted, called, keys, settle, ready } = setup();
    ready();
    host.receive({ type: "ready", protocolVersion: 2 });
    expect(host.closed).toBe(true);
    host.receive({ type: "rpc.call", token: TOKEN, id: 1, method: "file.url", params: { path: PATH } });
    host.receive({
      type: "key",
      token: TOKEN,
      code: "Escape",
      ctrl: false,
      alt: false,
      shift: false,
      meta: false,
    });
    host.theme({ "--fd-bg": "#000" });
    host.focusEntered();
    await settle();
    expect(posted).toEqual([]);
    expect(called).toEqual([]);
    expect(keys).toEqual([]);
  });

  it("drops the answer of a call that was running when the host closed", async () => {
    const { host, posted, called, settle, ready } = setup();
    ready();
    host.receive({ type: "rpc.call", token: TOKEN, id: 1, method: "file.url", params: { path: OTHER } });
    host.receive({ type: "ready", protocolVersion: 2 });
    await settle();
    expect(called).toEqual(["fileUrl"]);
    expect(posted).toEqual([]);
  });

  // A page the frame navigated to keeps the frame's window, need not say ready and can call before
  // the frame's load event; it never received init, so it lacks the token (M5-7).
  it("an rpc.call without the init token is not answered and closes the host", async () => {
    for (const token of [undefined, "page-token-guessed-wrongly", 7]) {
      const { host, posted, called, keys, settle, ready } = setup();
      ready();
      host.receive({ type: "rpc.call", token, id: 1, method: "file.url", params: { path: PATH } });
      expect(host.closed).toBe(true);
      host.receive({ type: "rpc.call", token: TOKEN, id: 2, method: "file.url", params: { path: PATH } });
      host.receive({
        type: "key",
        token: TOKEN,
        code: "Escape",
        ctrl: false,
        alt: false,
        shift: false,
        meta: false,
      });
      await settle();
      expect(called).toEqual([]);
      expect(keys).toEqual([]);
      expect(posted).toEqual([]);
    }
  });

  it("closes on a key or focus message without the init token", () => {
    const keyed = setup();
    keyed.ready();
    keyed.host.receive({ type: "key", code: "Escape", ctrl: false, alt: false, shift: false, meta: false });
    expect(keyed.host.closed).toBe(true);
    expect(keyed.keys).toEqual([]);
    const focus = setup();
    focus.ready();
    focus.host.receive({ type: "focus.leave" });
    expect(focus.host.closed).toBe(true);
    expect(focus.left()).toBe(0);
  });

  it("answers a call that fails in an unforeseen way, so the page does not wait for it", async () => {
    const { host, calls, posted, ready, settle } = setup();
    calls.stat = () => Promise.reject(new Error("broken"));
    ready();
    host.receive({ type: "rpc.call", token: TOKEN, id: 4, method: "stat", params: { path: PATH } });
    await settle();
    expect(posted).toEqual([
      { type: "rpc.error", id: 4, error: { code: "IO_ERROR", message: "stat failed" } },
    ]);
  });

  it("refuses params of any shape without failing on them", async () => {
    const { host, posted, ready, settle } = setup();
    ready();
    let nested: unknown = 1;
    for (let level = 0; level < 5000; level += 1) nested = [nested];
    host.receive({ type: "rpc.call", token: TOKEN, id: 5, method: "stat", params: nested });
    await settle();
    expect(posted).toMatchObject([{ type: "rpc.error", id: 5, error: { code: "VALIDATION_ERROR" } }]);
  });

  it("keeps a viewer's state of at most 16 KiB, and refuses any other", async () => {
    const save = async (state: unknown, slot: "viewer" | "tab" = "viewer") => {
      const { host, posted, called, ready, settle } = setup(true, slot);
      ready();
      called.length = 0;
      host.receive({
        type: "rpc.call",
        token: TOKEN,
        id: 1,
        method: "state.save",
        params: slot === "tab" ? { state } : { path: PATH, state },
      });
      await settle();
      const [answer] = posted;
      return { called, code: answer?.type === "rpc.error" ? answer.error.code : answer?.type };
    };
    expect(await save({ page: 3 })).toEqual({ called: ["saveState"], code: "rpc.result" });
    expect(await save("x".repeat(16 * 1024))).toEqual({ called: [], code: "VALIDATION_ERROR" });
    let nested: unknown = 1;
    for (let level = 0; level < 5000; level += 1) nested = [nested];
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;
    for (const state of [nested, cycle]) {
      expect(await save(state)).toEqual({ called: [], code: "VALIDATION_ERROR" });
    }
    expect(await save({ page: 3 }, "tab")).toEqual({ called: ["saveState"], code: "rpc.result" });
  });

  it("takes the state of a page in a tab without a file, and a viewer's only with one", async () => {
    for (const [slot, params] of [
      ["tab", { path: PATH, state: 1 }],
      ["viewer", { state: 1 }],
    ] as const) {
      const { host, posted, called, ready, settle } = setup(true, slot);
      ready();
      host.receive({ type: "rpc.call", token: TOKEN, id: 1, method: "state.save", params });
      await settle();
      expect(called).toEqual([]);
      expect(posted).toMatchObject([{ type: "rpc.error", error: { code: "VALIDATION_ERROR" } }]);
    }
  });

  it("refuses every file call of a page in a tab, whatever its plugin may read", async () => {
    const { host, posted, called, ready, settle } = setup(true, "tab");
    ready();
    const calls = [
      ["listDirectory", { path: PATH }],
      ["stat", { path: PATH }],
      ["file.url", { path: PATH }],
      ["rendition.url", { path: PATH, edge: 100 }],
    ] as const;
    for (const [id, [method, params]] of calls.entries()) {
      host.receive({ type: "rpc.call", token: TOKEN, id, method, params });
    }
    await settle();
    expect(called).toEqual([]);
    expect(posted).toMatchObject(
      calls.map((_, id) => ({ type: "rpc.error", id, error: { code: "UNSUPPORTED" } })),
    );
  });

  it("tells the page about dropped files, those that came before it was ready right after init", () => {
    const { host, posted } = setup(true, "tab");
    const [a, b] = ["a.txt", "b.txt"].map((displayName) => ({
      path: PATH,
      displayName,
      kind: "file" as const,
    }));
    if (a === undefined || b === undefined) throw new Error("No files");
    host.filesDropped([a]);
    expect(posted).toEqual([]);
    host.receive({ type: "ready", protocolVersion: 2 });
    host.filesDropped([b]);
    host.filesDropped([]);
    expect(posted.slice(1)).toEqual([
      { type: "files.dropped", files: [a] },
      { type: "files.dropped", files: [b] },
    ]);
    // A second page in the frame hears nothing.
    host.receive({ type: "ready", protocolVersion: 2 });
    host.filesDropped([a]);
    expect(posted).toHaveLength(3);
  });
});

describe("FrameHost, tasks of the page's plugin (ADR-0045)", () => {
  const JOB = {
    jobId: "job-1",
    kind: "task",
    taskId: "scan",
    status: "running",
    progress: { phase: "working", bytesDone: 0, itemsDone: 0 },
  } as const;
  const tasksPage = (runsTasks = true) => {
    const page = setup(true, "tab", undefined, RENDITION, false, runsTasks);
    page.ready();
    let id = 0;
    const call = async (method: string, params: unknown) => {
      id += 1;
      page.host.receive({ type: "rpc.call", token: TOKEN, id, method, params });
      await page.settle();
      return page.posted.splice(0);
    };
    return { ...page, call };
  };

  it("starts a task, then says how its job is", async () => {
    const { host, call, posted, called } = tasksPage();
    host.jobsChanged([JOB]);
    expect(posted.splice(0)).toEqual([{ type: "job.changed", job: JOB }]);
    expect(await call("task.start", { taskId: "scan", input: { folder: "a" } })).toEqual([
      { type: "rpc.result", id: 1, result: { jobId: "job-1" } },
      { type: "job.changed", job: JOB },
    ]);
    expect(called).toEqual(["startTask"]);
  });

  it("says that a job nobody knows any more has failed, but not to a page that was closed", async () => {
    for (const closed of [false, true]) {
      const { host, posted, called, settle } = tasksPage();
      host.jobsChanged([JOB]);
      posted.length = 0;
      host.jobsChanged([]);
      if (closed) host.close();
      await settle();
      expect(called).toEqual(["findJob job-1"]);
      expect(posted).toMatchObject(closed ? [] : [{ type: "job.changed", job: { status: "failed" } }]);
    }
  });

  it("refuses an input that is not JSON or too deep, before the core is asked", async () => {
    const { call, called } = tasksPage();
    let deep: unknown = 1;
    for (let level = 0; level < 5000; level += 1) deep = [deep];
    for (const input of [undefined, new Map(), deep]) {
      expect(await call("task.start", { taskId: "scan", input })).toMatchObject([
        { type: "rpc.error", error: { code: "VALIDATION_ERROR" } },
      ]);
    }
    expect(called).toEqual([]);
  });

  it("cancels only a task of its plugin", async () => {
    const { host, call, posted, called } = tasksPage();
    host.jobsChanged([JOB, { ...JOB, jobId: "job-2", kind: "plan" }]);
    posted.length = 0;
    for (const jobId of ["job-2", "job-of-another"]) {
      expect(await call("task.cancel", { jobId })).toMatchObject([{ error: { code: "NOT_FOUND" } }]);
    }
    expect(called).toEqual([]);
    expect(await call("task.cancel", { jobId: "job-1" })).toMatchObject([
      { type: "rpc.result", result: null },
    ]);
    expect(called).toEqual(["cancelTask"]);
  });

  it("refuses a plugin that does not list the capability", async () => {
    const { call, called } = tasksPage(false);
    expect(await call("task.start", { taskId: "scan", input: 1 })).toMatchObject([
      { error: { code: "PERMISSION_DENIED" } },
    ]);
    expect(called).toEqual([]);
  });
});

describe("FrameHost, what the page's plugin stored (ADR-0046)", () => {
  it("reads and changes entries, and asks for none that the store would not take", async () => {
    const page = setup(true, "tab");
    page.host.receive({ type: "ready", protocolVersion: 2 });
    page.posted.length = 0;
    const ask = async (method: string, params: unknown) => {
      page.posted.length = 0;
      page.host.receive({ type: "rpc.call", token: TOKEN, id: 1, method, params });
      await vi.waitFor(() => expect(page.posted).toHaveLength(1));
      return page.posted[0];
    };
    expect(await ask("kv.get", { key: "a" })).toMatchObject({ result: { value: 1 } });
    expect(await ask("kv.set", { key: "a", value: [1] })).toMatchObject({ result: null });
    expect(await ask("kv.list", { prefix: "a" })).toMatchObject({ result: { keys: ["a"] } });
    expect(await ask("kv.delete", { key: "a" })).toMatchObject({ result: null });
    const asked = ["data.get", "data.set", "data.list", "data.delete"];
    expect(page.called).toEqual(asked);
    const refused = { error: { code: "VALIDATION_ERROR" } };
    expect(await ask("kv.set", { key: "a", value: "x".repeat(64 * 1024) })).toMatchObject(refused);
    expect(await ask("kv.set", { key: "", value: 1 })).toMatchObject(refused);
    expect(await ask("kv.get", { key: "a", scope: "global" })).toMatchObject(refused);
    expect(page.called).toEqual(asked);
  });
});
