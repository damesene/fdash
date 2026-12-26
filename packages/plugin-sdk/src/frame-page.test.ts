import type { FrameToHost } from "@fdash-app/contracts";
import { describe, expect, it, vi } from "vitest";
import { connect, FRAME_CALL_TIMEOUT_MS } from "./frame-page.ts";
import type { FrameDragEvent, FrameKeyEvent, FrameMessageEvent, FrameWindow } from "./frame-window.ts";
import { FrameCallError } from "./page-api.ts";

const PATH = { rootId: "media", segments: ["a.txt"] };
const TOKEN = "page-token-0123456789abcdef";
const INIT = {
  type: "init",
  protocolVersion: 2,
  token: TOKEN,
  pluginId: "text-viewer",
  slot: "viewer",
  theme: { "--fd-fg": "#111" },
  locale: "cs",
  appKeys: ["Escape", "Ctrl+Tab"],
  file: { path: PATH, displayName: "a.txt" },
};

function fakeWindow() {
  const sent: FrameToHost[] = [];
  const parent = { postMessage: (message: FrameToHost) => sent.push(message) };
  const style: Record<string, string> = {};
  let onMessage: (event: FrameMessageEvent) => void = () => undefined;
  let onKey: (event: FrameKeyEvent) => void = () => undefined;
  const onGone = new Map<string, () => void>();
  const onDrag = new Map<string, (event: FrameDragEvent) => void>();
  const view: FrameWindow = {
    parent,
    addEventListener: (type: string, listener: never) => {
      if (type === "message") onMessage = listener;
      else if (type === "keydown") onKey = listener;
      else if (type === "pagehide" || type === "visibilitychange") onGone.set(type, listener);
      else onDrag.set(type, listener);
    },
    document: {
      documentElement: {
        style: {
          setProperty: (name, value) => {
            style[name] = value;
          },
        },
      },
    },
  };
  const fromParent = (data: unknown) => onMessage({ data, source: parent });
  const key = (code: string, mods: Partial<FrameKeyEvent> = {}) => {
    let prevented = false;
    onKey({
      code,
      key: "",
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      metaKey: false,
      ...mods,
      preventDefault: () => {
        prevented = true;
      },
    });
    return prevented;
  };
  /** Drags something over the page or drops it: what the browser may still do with it. */
  const drag = (type: "dragover" | "drop", types: readonly string[], defaultPrevented = false) => {
    let prevented = defaultPrevented;
    const dataTransfer = { types, dropEffect: "copy" };
    onDrag.get(type)?.({
      defaultPrevented,
      dataTransfer,
      preventDefault: () => {
        prevented = true;
      },
    });
    return { prevented, dropEffect: dataTransfer.dropEffect };
  };
  return {
    view,
    sent,
    style,
    fromParent,
    onMessage: (event: FrameMessageEvent) => onMessage(event),
    key,
    drag,
    gone: (type: "pagehide" | "visibilitychange") => onGone.get(type)?.(),
  };
}

describe("connect", () => {
  it("says ready, takes init from the parent only and applies the theme", async () => {
    const page = fakeWindow();
    const connecting = connect(page.view);
    expect(page.sent).toEqual([{ type: "ready", protocolVersion: 2 }]);
    page.onMessage({ data: { ...INIT, pluginId: "evil" }, source: {} });
    page.fromParent({ ...INIT, protocolVersion: 1 });
    page.fromParent(INIT);
    const connected = await connecting;
    expect(connected).toMatchObject({
      pluginId: "text-viewer",
      slot: "viewer",
      locale: "cs",
      file: INIT.file,
    });
    expect(page.style).toEqual({ "--fd-fg": "#111" });
    page.fromParent({ type: "theme", theme: { "--fd-fg": "#eee" } });
    expect(page.style).toEqual({ "--fd-fg": "#eee" });
  });

  it("calls fdash and validates the result of the method called", async () => {
    const page = fakeWindow();
    const connecting = connect(page.view);
    page.fromParent(INIT);
    const connected = await connecting;
    const url = connected.fileUrl(PATH);
    expect(page.sent.at(-1)).toEqual({
      type: "rpc.call",
      token: TOKEN,
      id: 0,
      method: "file.url",
      params: { path: PATH },
    });
    page.fromParent({ type: "rpc.result", id: 0, result: { url: "https://x/cap", expiresInSeconds: 60 } });
    await expect(url).resolves.toEqual({ url: "https://x/cap", expiresInSeconds: 60 });
    const bad = connected.call("stat", { path: PATH });
    page.fromParent({ type: "rpc.result", id: 1, result: { url: "no entry" } });
    await expect(bad).rejects.toMatchObject({ code: "PROTOCOL_ERROR" });
    const refused = connected.call("stat", { path: PATH });
    page.fromParent({ type: "rpc.error", id: 2, error: { code: "PERMISSION_DENIED", message: "No" } });
    await expect(refused).rejects.toBeInstanceOf(FrameCallError);
  });

  it("answers the first fileUrl of the opened file with the URL init carried, later ones by a call", async () => {
    const page = fakeWindow();
    const connecting = connect(page.view);
    const preloaded = { url: "https://x/cap?token=first", expiresInSeconds: 60 };
    page.fromParent({ ...INIT, fileUrl: preloaded });
    const connected = await connecting;
    // Another file first: it is asked for, and the opened file's URL stays for its first call.
    void connected.fileUrl({ rootId: "media", segments: ["b.txt"] });
    expect(page.sent).toHaveLength(2);
    await expect(connected.fileUrl(PATH)).resolves.toEqual(preloaded);
    expect(page.sent).toHaveLength(2);
    void connected.fileUrl(PATH);
    expect(page.sent.at(-1)).toMatchObject({ type: "rpc.call", method: "file.url", params: { path: PATH } });
  });

  it("asks again when the URL init carried expired", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const page = fakeWindow();
      const connecting = connect(page.view);
      page.fromParent({ ...INIT, fileUrl: { url: "https://x/cap", expiresInSeconds: 60 } });
      const connected = await connecting;
      vi.setSystemTime(Date.now() + 61_000);
      void connected.fileUrl(PATH);
      expect(page.sent.at(-1)).toMatchObject({ type: "rpc.call", method: "file.url" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("fails a call fdash does not answer in time, and ignores a late answer (m6-plan item 16)", async () => {
    const page = fakeWindow();
    const timers: { readonly run: () => void; readonly ms: number }[] = [];
    const cleared: unknown[] = [];
    const view = {
      ...page.view,
      setTimeout: (run: () => void, ms: number) => timers.push({ run, ms }),
      clearTimeout: (timer: unknown) => cleared.push(timer),
    };
    const connecting = connect(view);
    page.fromParent(INIT);
    const connected = await connecting;
    const answered = connected.call("stat", { path: PATH });
    page.fromParent({ type: "rpc.error", id: 0, error: { code: "NOT_FOUND", message: "Gone" } });
    await expect(answered).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(cleared).toEqual([1]);
    const lost = connected.call("stat", { path: PATH });
    expect(timers.map((timer) => timer.ms)).toEqual([FRAME_CALL_TIMEOUT_MS, FRAME_CALL_TIMEOUT_MS]);
    timers[1]?.run();
    await expect(lost).rejects.toMatchObject({
      code: "IO_ERROR",
      message: "fdash did not answer stat in time",
    });
    page.fromParent({ type: "rpc.error", id: 1, error: { code: "NOT_FOUND", message: "Late" } });
  });

  // Both sides validate (brief 8.7, M5-26): a page's invalid call never reaches fdash.
  it("refuses a call with invalid params without sending it", async () => {
    const page = fakeWindow();
    const connecting = connect(page.view);
    page.fromParent(INIT);
    const connected = await connecting;
    const before = page.sent.length;
    const invalid = { path: "a.txt" } as unknown as Parameters<typeof connected.call<"stat">>[1];
    await expect(connected.call("stat", invalid)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    const withArgs = { commandId: "text-viewer.wrap", args: [1] } as unknown as { commandId: string };
    await expect(connected.call("invokeCommand", withArgs)).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
    });
    expect(page.sent).toHaveLength(before);
  });

  it("forwards only the keys fdash owns, and hands focus back", async () => {
    const page = fakeWindow();
    const connecting = connect(page.view);
    page.fromParent(INIT);
    const connected = await connecting;
    expect(page.key("Escape")).toBe(true);
    expect(page.key("Tab", { ctrlKey: true })).toBe(true);
    expect(page.key("KeyA")).toBe(false);
    expect(page.key("ControlLeft", { ctrlKey: true })).toBe(false);
    connected.giveBackFocus();
    expect(page.sent.slice(1)).toEqual([
      { type: "key", token: TOKEN, code: "Escape", ctrl: false, alt: false, shift: false, meta: false },
      { type: "key", token: TOKEN, code: "Tab", ctrl: true, alt: false, shift: false, meta: false },
      { type: "focus.leave", token: TOKEN },
    ]);
  });

  it("forwards an app key pressed without a code (a macro key), with the code of its key", async () => {
    const page = fakeWindow();
    const connecting = connect(page.view);
    page.fromParent(INIT);
    await connecting;
    expect(page.key("", { key: "Escape" })).toBe(true);
    expect(page.key("", { key: "a" })).toBe(false);
    expect(page.key("", { key: "Shift", shiftKey: true })).toBe(false);
    expect(page.sent.slice(1)).toEqual([
      { type: "key", token: TOKEN, code: "Escape", ctrl: false, alt: false, shift: false, meta: false },
    ]);
  });

  it("refuses files the page does nothing with, and leaves the rest alone", () => {
    const page = fakeWindow();
    void connect(page.view);
    for (const type of ["dragover", "drop"] as const) {
      expect(page.drag(type, ["Files"])).toEqual({ prevented: true, dropEffect: "none" });
      expect(page.drag(type, ["Files"], true)).toEqual({ prevented: true, dropEffect: "copy" });
      expect(page.drag(type, ["text/plain"])).toEqual({ prevented: false, dropEffect: "copy" });
    }
  });

  it("follows a change of the keys, and tells listeners the whole context", async () => {
    const page = fakeWindow();
    const connecting = connect(page.view);
    page.fromParent(INIT);
    const connected = await connecting;
    const seen: unknown[] = [];
    connected.onContext((context) => seen.push(context));
    page.fromParent({ type: "context.changed", locale: "en", appKeys: ["Alt+V", "F4"] });
    const phone = { device: "phone", shown: false, settings: { size: "auto" } };
    page.fromParent({ type: "context.changed", locale: "en", appKeys: ["F4"], ...phone });
    // An older fdash says neither: a computer, and a page in sight.
    expect(seen).toEqual([
      { locale: "en", device: "computer", shown: true },
      { locale: "en", ...phone },
    ]);
    expect(page.key("F4")).toBe(true);
    expect(page.key("Escape")).toBe(false);
  });

  it("tells listeners about the focus", async () => {
    const page = fakeWindow();
    const connecting = connect(page.view);
    page.fromParent(INIT);
    const connected = await connecting;
    const seen: string[] = [];
    connected.onFocus(() => seen.push("focus"));
    page.fromParent({ type: "focus.enter" });
    expect(seen).toEqual(["focus"]);
  });

  it("tells listeners about dropped files; what came before the first one waits for it", async () => {
    const page = fakeWindow();
    const connecting = connect(page.view);
    page.fromParent({ ...INIT, slot: "tab", file: undefined, files: [] });
    const connected = await connecting;
    const drop = (displayName: string) =>
      page.fromParent({ type: "files.dropped", files: [{ path: PATH, displayName, kind: "file" }] });
    drop("a.txt");
    drop("b.txt");
    const seen: string[][] = [];
    connected.onFilesDropped((files) => seen.push(files.map((file) => file.displayName)));
    drop("c.txt");
    expect(seen).toEqual([["a.txt", "b.txt"], ["c.txt"]]);
  });

  it("reports the file a viewer shows only to an fdash offering it, as a validated call", async () => {
    const older = fakeWindow();
    const connectingOlder = connect(older.view);
    older.fromParent(INIT);
    const onOlder = await connectingOlder;
    expect(onOlder.capabilities).toEqual([]);
    await expect(onOlder.showing(PATH)).resolves.toBe(false);
    expect(older.sent).toEqual([{ type: "ready", protocolVersion: 2 }]);

    const page = fakeWindow();
    const connecting = connect(page.view);
    page.fromParent({ ...INIT, capabilities: ["frame.viewer.showing", "frame.future"] });
    const connected = await connecting;
    const next = { rootId: "media", segments: ["b.txt"] };
    const shown = connected.showing(next);
    expect(page.sent.at(-1)).toEqual({
      type: "rpc.call",
      token: TOKEN,
      id: 0,
      method: "viewer.showing",
      params: { path: next },
    });
    page.fromParent({ type: "rpc.result", id: 0, result: null });
    await expect(shown).resolves.toBe(true);
    const outside = connected.showing({ rootId: "media", segments: ["x", "c.txt"] });
    page.fromParent({ type: "rpc.error", id: 1, error: { code: "PERMISSION_DENIED", message: "No" } });
    await expect(outside).rejects.toBeInstanceOf(FrameCallError);
  });

  it("asks for renditions only of an fdash offering them, the opened file's first from init", async () => {
    const older = fakeWindow();
    const connectingOlder = connect(older.view);
    older.fromParent(INIT);
    await expect((await connectingOlder).rendition(PATH, 1000)).resolves.toBeUndefined();
    expect(older.sent).toHaveLength(1);

    const page = fakeWindow();
    const connecting = connect(page.view);
    const preloaded = {
      url: "http://fdash/api/v1/fs/rendition?token=t",
      edge: 2048,
      pixelSize: { width: 4000, height: 3000 },
      placeholder: { format: "thumbhash", value: "AAAA" },
    };
    page.fromParent({ ...INIT, capabilities: ["frame.renditions"], rendition: preloaded });
    const connected = await connecting;
    // The size fdash chose while the frame loaded covers the ask: answered without a call.
    await expect(connected.rendition(PATH, 1900)).resolves.toEqual(preloaded);
    expect(page.sent).toHaveLength(1);
    // Used once: the next ask is a call, its answer validated.
    const asked = connected.rendition(PATH, 3000);
    expect(page.sent.at(-1)).toEqual({
      type: "rpc.call",
      token: TOKEN,
      id: 0,
      method: "rendition.url",
      params: { path: PATH, edge: 3000 },
    });
    page.fromParent({ type: "rpc.result", id: 0, result: { url: "u", edge: 2048, extra: 1 } });
    await expect(asked).rejects.toBeInstanceOf(FrameCallError);
  });

  it("asks again when the preloaded rendition is smaller than the ask", async () => {
    const page = fakeWindow();
    const connecting = connect(page.view);
    page.fromParent({ ...INIT, capabilities: ["frame.renditions"], rendition: { url: "u", edge: 512 } });
    const connected = await connecting;
    const asked = connected.rendition(PATH, 1500);
    expect(page.sent.at(-1)).toMatchObject({ method: "rendition.url", params: { path: PATH, edge: 1500 } });
    page.fromParent({ type: "rpc.result", id: 0, result: { url: "v", edge: 2048 } });
    await expect(asked).resolves.toEqual({ url: "v", edge: 2048 });
  });

  it("reads the plugin's settings only of an fdash offering them", async () => {
    const older = fakeWindow();
    const connectingOlder = connect(older.view);
    older.fromParent(INIT);
    await expect((await connectingOlder).settings()).resolves.toBeUndefined();
    expect(older.sent).toHaveLength(1);

    const page = fakeWindow();
    const connecting = connect(page.view);
    page.fromParent({ ...INIT, capabilities: ["frame.settings"] });
    const read = (await connecting).settings();
    expect(page.sent.at(-1)).toEqual({
      type: "rpc.call",
      token: TOKEN,
      id: 0,
      method: "settings.get",
      params: {},
    });
    page.fromParent({ type: "rpc.result", id: 0, result: { largeScreenSize: "large" } });
    await expect(read).resolves.toEqual({ largeScreenSize: "large" });
  });

  it("saves settings only on an fdash offering it, and answers all of them", async () => {
    const older = fakeWindow();
    const connectingOlder = connect(older.view);
    older.fromParent({ ...INIT, capabilities: ["frame.settings"] });
    const refused = (await connectingOlder).saveSettings({ wrap: true });
    await expect(refused).rejects.toMatchObject({ code: "UNSUPPORTED" });
    expect(older.sent).toHaveLength(1);

    const page = fakeWindow();
    const connecting = connect(page.view);
    page.fromParent({ ...INIT, capabilities: ["frame.settings.set"] });
    const saved = (await connecting).saveSettings({ wrap: true });
    expect(page.sent.at(-1)).toMatchObject({ method: "settings.set", params: { values: { wrap: true } } });
    page.fromParent({ type: "rpc.result", id: 0, result: { wrap: true, size: 2 } });
    await expect(saved).resolves.toEqual({ wrap: true, size: 2 });
  });

  it("knows the device and whether it is shown from the start", async () => {
    const older = fakeWindow();
    const connectingOlder = connect(older.view);
    older.fromParent(INIT);
    expect(await connectingOlder).toMatchObject({ device: "computer", shown: true });
    const page = fakeWindow();
    const connecting = connect(page.view);
    page.fromParent({ ...INIT, device: "phone", shown: false });
    expect(await connecting).toMatchObject({ device: "phone", shown: false });
  });

  it("answers the first ask from a preloaded rendition sized to the source, whatever the ask", async () => {
    const page = fakeWindow();
    const connecting = connect(page.view);
    const fitted = { url: "u", edge: 1024, pixelSize: { width: 4000, height: 3000 } };
    page.fromParent({ ...INIT, capabilities: ["frame.renditions"], rendition: fitted });
    await expect((await connecting).rendition(PATH, 1280)).resolves.toEqual(fitted);
    expect(page.sent).toHaveLength(1);
  });

  // Frame protocol 2 (M5-7): the token of the first init, on every call; a later init changes nothing.
  it("sends the token of the first init with every message after ready", async () => {
    const page = fakeWindow();
    expect(page.key("Escape")).toBe(false);
    const connecting = connect(page.view);
    page.fromParent(INIT);
    page.fromParent({ ...INIT, token: "another-token-0123456789ab", appKeys: ["KeyA"] });
    const connected = await connecting;
    void connected.call("stat", { path: PATH });
    expect(page.key("KeyA")).toBe(false);
    expect(page.key("Escape")).toBe(true);
    expect(page.sent.slice(1)).toEqual([
      { type: "rpc.call", token: TOKEN, id: 0, method: "stat", params: { path: PATH } },
      { type: "key", token: TOKEN, code: "Escape", ctrl: false, alt: false, shift: false, meta: false },
    ]);
  });

  describe("the view state (capability frame.state)", () => {
    const STATE = { page: 3, zoom: { kind: "width" } };
    const saved = (page: ReturnType<typeof fakeWindow>) =>
      page.sent.flatMap((message) =>
        message.type === "rpc.call" && message.method === "state.save" ? [message.params] : [],
      );
    const connected = async (init: object = {}, timers: Partial<FrameWindow> = {}) => {
      const page = fakeWindow();
      const connecting = connect({ ...page.view, ...timers });
      page.fromParent({ ...INIT, capabilities: ["frame.viewer.showing", "frame.state"], ...init });
      return { page, frame: await connecting };
    };

    it("tells the page whether it is in a window of its own", async () => {
      expect((await connected()).frame.detached).toBe(false);
      expect((await connected({ detached: true })).frame.detached).toBe(true);
    });

    it("gives a page in a tab its files and saves its state without a file", async () => {
      const files = [{ path: PATH, displayName: "a", kind: "directory" }];
      const { page, frame } = await connected({ slot: "tab", file: undefined, files });
      expect([frame.slot, frame.file, frame.files]).toEqual(["tab", undefined, files]);
      frame.saveState({ session: 1 });
      expect(saved(page)).toEqual([{ state: { session: 1 } }]);
      expect((await connected()).frame.files).toBeUndefined();
    });

    it("saves the state of a page in a tab without a file whatever file it says it shows", async () => {
      const { page, frame } = await connected({ slot: "tab", file: undefined, files: [] });
      void frame.showing(PATH);
      frame.saveState({ session: 1 });
      page.gone("pagehide");
      expect(saved(page)).toEqual([{ state: { session: 1 } }]);
    });

    it("gives the page what it saved, and saves nothing fdash has already", async () => {
      const { page, frame } = await connected({ state: STATE });
      expect(frame.state).toEqual(STATE);
      frame.saveState(STATE);
      expect(saved(page)).toEqual([]);
      frame.saveState({ ...STATE, page: 4 });
      expect(saved(page)).toEqual([{ path: PATH, state: { ...STATE, page: 4 } }]);
    });

    it("sends what waits when the page goes or is out of sight, not after another file is shown", async () => {
      const timers = { setTimeout: () => 0, clearTimeout: () => undefined };
      const { page, frame } = await connected({}, timers);
      for (const state of [1, 2]) frame.saveState(state);
      page.gone("visibilitychange");
      frame.saveState(3);
      page.gone("pagehide");
      expect(saved(page)).toEqual([1, 2, 3].map((state) => ({ path: PATH, state })));
      frame.saveState(4);
      const next = { rootId: "media", segments: ["b.txt"] };
      void frame.showing(next);
      page.gone("pagehide");
      expect(saved(page)).toHaveLength(3);
      frame.saveState(5);
      page.gone("pagehide");
      expect(saved(page).at(-1)).toEqual({ path: next, state: 5 });
    });

    it("refuses a state that is too large or not JSON, before it leaves the page", async () => {
      const { page, frame } = await connected();
      expect(() => frame.saveState("x".repeat(16 * 1024))).toThrow(FrameCallError);
      expect(() => frame.saveState(Number.NaN)).toThrow(FrameCallError);
      const cycle: Record<string, never> = {};
      cycle.self = cycle as never;
      expect(() => frame.saveState(cycle)).toThrow(FrameCallError);
      expect(() => frame.saveState(() => cycle)).toThrow(FrameCallError);
      expect(saved(page)).toEqual([]);
    });

    it("does nothing on an fdash that does not keep states", async () => {
      const { page, frame } = await connected({ capabilities: [] });
      frame.saveState(1);
      expect([frame.state, saved(page)]).toEqual([undefined, []]);
    });
  });
});

describe("tasks of a page (ADR-0045)", () => {
  const JOB = {
    jobId: "job-1",
    kind: "task",
    taskId: "scan",
    status: "running",
    progress: { phase: "working", bytesDone: 0, itemsDone: 0 },
  };
  const open = async (capabilities: readonly string[] = ["frame.tasks"]) => {
    const frame = fakeWindow();
    const connected = connect(frame.view);
    frame.fromParent({ ...INIT, capabilities });
    return { frame, page: await connected };
  };

  it("starts a task and cancels it by the id of its job", async () => {
    const { frame, page } = await open();
    const started = page.startTask("scan", { folder: "a" }, "Reading a");
    await Promise.resolve();
    expect(frame.sent.at(-1)).toMatchObject({
      method: "task.start",
      params: { taskId: "scan", input: { folder: "a" }, title: "Reading a" },
    });
    frame.fromParent({ type: "rpc.result", id: 0, result: { jobId: "job-1" } });
    expect(await started).toBe("job-1");
    const cancelled = page.cancelTask("job-1");
    await Promise.resolve();
    expect(frame.sent.at(-1)).toMatchObject({ method: "task.cancel", params: { jobId: "job-1" } });
    frame.fromParent({ type: "rpc.result", id: 1, result: null });
    await expect(cancelled).resolves.toBeUndefined();
  });

  it("keeps the jobs it hears of until the page listens, each in its last state", async () => {
    const { frame, page } = await open();
    frame.fromParent({ type: "job.changed", job: JOB });
    frame.fromParent({ type: "job.changed", job: { ...JOB, status: "succeeded" } });
    const heard: string[] = [];
    page.onJob(({ jobId, status }) => heard.push(`${jobId} ${status}`));
    frame.fromParent({ type: "job.changed", job: { ...JOB, jobId: "job-2" } });
    expect(heard).toEqual(["job-1 succeeded", "job-2 running"]);
  });

  it("sends nothing that fdash would not take", async () => {
    const old = await open([]);
    await expect(old.page.startTask("scan", 1)).rejects.toMatchObject({ code: "UNSUPPORTED" });
    await expect(old.page.cancelTask("job-1")).rejects.toMatchObject({ code: "UNSUPPORTED" });
    const { frame, page } = await open();
    await expect(page.startTask("scan", new Map())).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(frame.sent.filter((message) => message.type === "rpc.call")).toEqual([]);
  });
});

describe("the store of a page (ADR-0046)", () => {
  it("reads and changes what the plugin stored, and refuses what fdash would not take", async () => {
    const frame = fakeWindow();
    const connected = connect(frame.view);
    frame.fromParent({ ...INIT, capabilities: ["frame.kv"] });
    const { kv } = await connected;
    let id = 0;
    const answered = async <T>(asked: Promise<T>, method: string, params: unknown, result: unknown) => {
      await Promise.resolve();
      expect(frame.sent.at(-1)).toMatchObject({ method, params });
      frame.fromParent({ type: "rpc.result", id, result });
      id += 1;
      return asked;
    };
    expect(await answered(kv.get("a"), "kv.get", { key: "a" }, { value: [1] })).toEqual([1]);
    expect(await answered(kv.get("b"), "kv.get", { key: "b" }, {})).toBeUndefined();
    await answered(kv.set("a", { n: 1 }), "kv.set", { key: "a", value: { n: 1 } }, null);
    await answered(kv.delete("a"), "kv.delete", { key: "a" }, null);
    expect(await answered(kv.list("a"), "kv.list", { prefix: "a" }, { keys: ["ab"] })).toEqual(["ab"]);
    const refused = { code: "VALIDATION_ERROR" };
    await expect(kv.set("a", "x".repeat(64 * 1024))).rejects.toMatchObject(refused);
    await expect(kv.get("")).rejects.toMatchObject(refused);
  });

  it("is not offered by an older fdash", async () => {
    const frame = fakeWindow();
    const connected = connect(frame.view);
    frame.fromParent(INIT);
    await expect((await connected).kv.get("a")).rejects.toMatchObject({ code: "UNSUPPORTED" });
  });
});
