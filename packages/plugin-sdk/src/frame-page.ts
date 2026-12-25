import {
  checkViewState,
  type ErrorBody,
  FRAME_CALL_CAPABILITIES,
  FRAME_PROTOCOL_VERSION,
  FRAME_RPC,
  type FrameRpcMethod,
  type FrameToHost,
  type HostToFrame,
  HostToFrameSchema,
  parseFrameRpcParams,
  physicalCode,
  preloadedRenditionFits,
  type ViewState,
} from "@fdash-app/contracts";
import { StateSaver } from "./state-saver.ts";

type Init = Extract<HostToFrame, { type: "init" }>;
/** The file a viewer shows: its path, display name and, when known, size and MIME type. */
export type FrameFile = NonNullable<Init["file"]>;
/**
 * A rendition of a file (capability `frame.renditions`): its URL and size bucket, the source
 * image's pixel size and a placeholder, each when fdash has it; no `url` means "show the original".
 */
export type FrameRendition = NonNullable<Init["rendition"]>;
// The schemas have no transforms: what a call sends is what fdash parses.
type Params<M extends FrameRpcMethod> = ReturnType<(typeof FRAME_RPC)[M]["params"]["parse"]>;
type Result<M extends FrameRpcMethod> = ReturnType<(typeof FRAME_RPC)[M]["result"]["parse"]>;

/** A key press as the page sees it; a DOM `KeyboardEvent` has these fields. */
export interface FrameKeyEvent {
  readonly code: string;
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
  preventDefault(): void;
}

/** Something dragged over the page; a DOM `DragEvent` has these fields. */
export interface FrameDragEvent {
  readonly defaultPrevented: boolean;
  readonly dataTransfer: { readonly types: readonly string[]; dropEffect: string } | null;
  preventDefault(): void;
}

/** A message event as the page sees it; a DOM `MessageEvent` has these fields. */
export interface FrameMessageEvent {
  readonly data: unknown;
  readonly source: unknown;
}

/**
 * What the SDK needs of the page's window (pass `window`): its parent to post to, its events and
 * its root element for the theme. Typed structurally, so the SDK needs no DOM types.
 */
export interface FrameWindow {
  readonly parent: unknown;
  addEventListener(type: "message", listener: (event: FrameMessageEvent) => void): void;
  addEventListener(type: "keydown", listener: (event: FrameKeyEvent) => void, capture: boolean): void;
  addEventListener(type: "pagehide" | "visibilitychange", listener: () => void): void;
  addEventListener(type: "dragover" | "drop", listener: (event: FrameDragEvent) => void): void;
  readonly document: {
    readonly documentElement: { readonly style: { setProperty(name: string, value: string): void } };
  };
  /**
   * Timers, for the time limit of a call (a browser window has them); without them a call waits
   * for its answer however long it takes.
   */
  readonly setTimeout?: (handler: () => void, ms: number) => unknown;
  readonly clearTimeout?: (timer: never) => void;
}

/**
 * How long a call waits for fdash's answer: fdash answers within seconds or not at all (the
 * server restarted, the connection dropped), and a page shows an error with Retry rather than
 * waiting forever (m6-plan item 16).
 */
export const FRAME_CALL_TIMEOUT_MS = 20_000;

/** A refused call: fdash's error code and message. */
export class FrameCallError extends Error {
  readonly code: ErrorBody["code"];

  constructor(error: ErrorBody) {
    super(error.message);
    this.name = "FrameCallError";
    this.code = error.code;
  }
}

/** What is around a page now, all of it, whichever part changed ({@link FramePage.onContext}). */
export interface FrameContext {
  readonly locale: string;
  /**
   * The plugin's settings, as {@link FramePage.settings} answers them; absent for a plugin that does not
   * use `frame.settings`, and when fdash could not read them.
   */
  readonly settings?: Result<"settings.get">;
}

/** A plugin page connected to fdash (brief 8.7). */
export interface FramePage {
  readonly pluginId: string;
  readonly slot: "viewer" | "sidePanel";
  readonly locale: string;
  /** The file a viewer was opened on. */
  readonly file: FrameFile | undefined;
  /**
   * Capabilities of the frame calls fdash answers beyond protocol 1's first set
   * (`frame.viewer.showing`); empty on an fdash before SDK 0.4.
   */
  readonly capabilities: readonly string[];
  /** Calls fdash; rejects with {@link FrameCallError} when fdash refuses. */
  call<M extends FrameRpcMethod>(method: M, params: Params<M>): Promise<Result<M>>;
  /**
   * A URL for reading a file's content (`fetch` with `Range`, `<img src>`, `<video src>`),
   * valid for `expiresInSeconds`. Needs `permissions.fs: "read"` in the manifest. The first call
   * for the file a viewer opened on answers at once with the URL fdash sent in `init`; any later
   * call (after the URL expired or a read failed) asks fdash for a new one.
   */
  fileUrl(path: FrameFile["path"]): Promise<Result<"file.url">>;
  /**
   * Tells fdash the viewer shows another file of its folder now (SDK 0.4, OQ-12): fdash names the
   * viewer after it and puts the panel's cursor on it. Resolves to `false` without asking when
   * fdash does not offer it (capability `frame.viewer.showing`); rejects with
   * {@link FrameCallError} for a file outside the folder the viewer was opened in.
   */
  showing(path: FrameFile["path"]): Promise<boolean>;
  /**
   * A rendition of an image file for showing it `edge` device pixels long (CSS pixels times
   * `devicePixelRatio`); fdash picks the nearest size it makes (`edge` of the answer). Resolves to
   * `undefined` without asking when fdash does not offer it (capability `frame.renditions`, also
   * to be listed in the manifest's `capabilities.uses`). The first call for the file a viewer
   * opened on answers at once with the rendition fdash sent in `init` when its size covers `edge`.
   * Needs `permissions.fs: "read"`.
   */
  rendition(path: FrameFile["path"], edge: number): Promise<FrameRendition | undefined>;
  /**
   * The plugin's settings for the user (capability `frame.settings`, listed in the manifest's
   * `capabilities.uses`): the values of the fields that are not secret, a field never saved with
   * its default. Resolves to `undefined` without asking on an fdash that does not offer it. Read
   * them at start; a change made while the page is open comes to {@link onContext}.
   */
  settings(): Promise<Result<"settings.get"> | undefined>;
  /**
   * What a page of this viewer saved for {@link file} before it was loaded again (after a reload of
   * fdash, say): `undefined` when there is nothing. An older version of the plugin may have saved it, so
   * check its shape.
   */
  readonly state: ViewState | undefined;
  /**
   * Saves where the user is in the file shown now (its page, its zoom), any JSON of at most
   * `VIEW_STATE_MAX_BYTES` (16 KiB); `null` forgets it. Call it at every change: the SDK sends at most one
   * every 300 ms and the last one always. Pass a function for a state that takes time to work out: the
   * SDK asks it only for a state it sends, also when the page is hidden by then. Does nothing on an fdash that does not offer it (capability
   * `frame.state`). Throws a {@link FrameCallError} for a state that is too large or not JSON.
   */
  saveState(state: ViewState | (() => ViewState)): void;
  /** Called when fdash shows another file in this page. */
  onFile(listener: (file: FrameFile) => void): void;
  /**
   * Called with the whole context when a part of it changes while the page is open: the language, the
   * plugin's settings or the keys fdash owns, which the SDK follows by itself. So it may be called
   * with values the page has already. An fdash before SDK 0.6 never calls it.
   */
  onContext(listener: (context: FrameContext) => void): void;
  /** Called when fdash hands the focus to the page. */
  onFocus(listener: () => void): void;
  /** Gives the focus back to fdash (Tab past the page's last control, say). */
  giveBackFocus(): void;
}

interface Pending {
  readonly method: FrameRpcMethod;
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
  readonly timer: unknown;
}

/**
 * Connects a plugin page to fdash: says `ready`, waits for `init`, applies the theme (`--fd-*`
 * custom properties on the root element) and keeps it current, forwards the keys fdash owns
 * (Escape closes a viewer), refuses files dropped on the page unless the page takes them (the browser
 * would open the file instead of fdash) and validates every message: only those from the parent window, of the
 * protocol's shape, and results of the method called. Every message after `ready` carries the
 * token fdash sent in `init` (frame protocol 2).
 */
export function connect(view: FrameWindow): Promise<FramePage> {
  const post = (message: FrameToHost) =>
    (view.parent as { postMessage(message: unknown, target: string): void }).postMessage(message, "*");
  const pending = new Map<number, Pending>();
  const fileListeners: ((file: FrameFile) => void)[] = [];
  const contextListeners: ((context: FrameContext) => void)[] = [];
  const focusListeners: (() => void)[] = [];
  let saver: StateSaver | undefined;
  /** The page shows another file from now on. */
  let shows: ((path: FrameFile["path"]) => void) | undefined;
  let nextId = 0;
  let appKeys = new Set<string>();
  // The channel's token from `init` (frame protocol 2): every later message carries it, so fdash
  // can tell this page from a document the frame navigates to (M5-7). Only the first `init` counts.
  let token: string | undefined;
  const applyTheme = (theme: Readonly<Record<string, string>>) => {
    const { style } = view.document.documentElement;
    // The protocol allows only `--fd-*` names (`FrameThemeSchema`), so these are custom properties.
    for (const [name, value] of Object.entries(theme)) style.setProperty(`--fd-${name.slice(5)}`, value);
  };
  return new Promise((resolve) => {
    view.addEventListener("message", (event) => {
      if (event.source !== view.parent) return;
      const parsed = HostToFrameSchema.safeParse(event.data);
      if (!parsed.success) return;
      const message = parsed.data;
      switch (message.type) {
        case "init":
          if (token !== undefined) return;
          token = message.token;
          appKeys = new Set(message.appKeys);
          applyTheme(message.theme);
          resolve(page(message));
          return;
        case "theme":
          applyTheme(message.theme);
          return;
        case "context.changed": {
          appKeys = new Set(message.appKeys);
          const { locale, settings } = message;
          for (const listener of contextListeners) {
            listener({ locale, ...(settings === undefined ? {} : { settings }) });
          }
          return;
        }
        case "file.show":
          shows?.(message.file.path);
          for (const listener of fileListeners) listener(message.file);
          return;
        case "focus.enter":
          for (const listener of focusListeners) listener();
          return;
        case "rpc.result": {
          const call = pending.get(message.id);
          if (call === undefined) return;
          pending.delete(message.id);
          view.clearTimeout?.(call.timer as never);
          const result = FRAME_RPC[call.method].result.safeParse(message.result);
          if (result.success) call.resolve(result.data);
          else
            call.reject(
              new FrameCallError({ code: "PROTOCOL_ERROR", message: `Invalid result of ${call.method}` }),
            );
          return;
        }
        case "rpc.error": {
          const call = pending.get(message.id);
          pending.delete(message.id);
          if (call !== undefined) view.clearTimeout?.(call.timer as never);
          call?.reject(new FrameCallError(message.error));
          return;
        }
        case "event":
          return;
      }
    });
    view.addEventListener(
      "keydown",
      (event) => {
        const chord = chordOf(event);
        if (token === undefined || chord === null || !appKeys.has(chord)) return;
        event.preventDefault();
        post({
          type: "key",
          token,
          code: physicalCode(event),
          ctrl: event.ctrlKey,
          alt: event.altKey,
          shift: event.shiftKey,
          meta: event.metaKey,
        });
      },
      true,
    );
    // The page is out of sight or goes: what waits is sent now.
    for (const type of ["pagehide", "visibilitychange"] as const) {
      view.addEventListener(type, () => saver?.flush());
    }
    for (const type of ["dragover", "drop"] as const) view.addEventListener(type, refuseFiles);
    post({ type: "ready", protocolVersion: FRAME_PROTOCOL_VERSION });
  });

  function page(init: Init): FramePage {
    const { token: pageToken } = init;
    const call = <M extends FrameRpcMethod>(method: M, params: Params<M>): Promise<Result<M>> =>
      new Promise((resolveCall, reject) => {
        // Both sides validate (brief 8.7): invalid params never leave the page.
        if (parseFrameRpcParams(method, params) === undefined) {
          reject(new FrameCallError({ code: "VALIDATION_ERROR", message: `Invalid params of ${method}` }));
          return;
        }
        const id = nextId;
        nextId += 1;
        // No answer in time: the call fails, so the page can offer Retry (m6-plan item 16).
        const timer = view.setTimeout?.(() => {
          if (!pending.delete(id)) return;
          reject(new FrameCallError({ code: "IO_ERROR", message: `fdash did not answer ${method} in time` }));
        }, FRAME_CALL_TIMEOUT_MS);
        pending.set(id, { method, resolve: resolveCall as (value: unknown) => void, reject, timer });
        post({ type: "rpc.call", token: pageToken, id, method, params });
      });
    const capabilities = init.capabilities ?? [];
    /** The file the page shows now: a state is of that one. */
    let shownPath = init.file?.path;
    const states = new StateSaver(
      view,
      (state) => {
        if (shownPath === undefined) return;
        // Refused only when fdash is gone or cannot keep it: nothing the page could do about it.
        call("state.save", { path: shownPath, state }).catch(() => undefined);
      },
      init.state,
    );
    shows = (path) => {
      states.reset();
      shownPath = path;
    };
    saver = states;
    // The content URL fdash sent with `init`, for the first `fileUrl` of the opened file (item 17).
    let preloaded =
      init.fileUrl === undefined || init.file === undefined
        ? undefined
        : {
            path: JSON.stringify(init.file.path),
            url: init.fileUrl,
            until: Date.now() + init.fileUrl.expiresInSeconds * 1000,
          };
    // The opened file's rendition fdash sent with `init`, for the first `rendition` call of it.
    let preloadedRendition =
      init.rendition === undefined || init.file === undefined
        ? undefined
        : { path: JSON.stringify(init.file.path), rendition: init.rendition };
    return {
      pluginId: init.pluginId,
      slot: init.slot,
      locale: init.locale,
      file: init.file,
      capabilities,
      call,
      fileUrl: (path) => {
        const ready = preloaded;
        if (ready !== undefined && ready.path === JSON.stringify(path)) {
          preloaded = undefined;
          if (Date.now() < ready.until) return Promise.resolve(ready.url);
        }
        return call("file.url", { path });
      },
      showing: async (path) => {
        shows?.(path);
        if (!capabilities.includes(FRAME_CALL_CAPABILITIES["viewer.showing"])) return false;
        await call("viewer.showing", { path });
        return true;
      },
      rendition: async (path, edge) => {
        if (!capabilities.includes(FRAME_CALL_CAPABILITIES["rendition.url"])) return undefined;
        const ready = preloadedRendition;
        if (ready !== undefined && ready.path === JSON.stringify(path)) {
          preloadedRendition = undefined;
          // fdash's rule for when the rendition it asked while the page loaded answers this ask.
          if (preloadedRenditionFits(ready.rendition, edge)) return ready.rendition;
        }
        return call("rendition.url", { path, edge });
      },
      settings: async () => {
        if (!capabilities.includes(FRAME_CALL_CAPABILITIES["settings.get"])) return undefined;
        return call("settings.get", {});
      },
      state: init.state,
      saveState: (state) => {
        const checked = typeof state === "function" ? () => usableState(state()) : usableState(state);
        if (!capabilities.includes(FRAME_CALL_CAPABILITIES["state.save"])) return;
        states.save(typeof checked === "function" ? checked : () => checked);
      },
      onFile: (listener) => fileListeners.push(listener),
      onContext: (listener) => contextListeners.push(listener),
      onFocus: (listener) => focusListeners.push(listener),
      giveBackFocus: () => post({ type: "focus.leave", token: pageToken }),
    };
  }
}

/** The state as fdash takes it. */
function usableState(state: ViewState): ViewState {
  const checked = checkViewState(state);
  if (!checked.ok) throw new FrameCallError({ code: "VALIDATION_ERROR", message: checked.problem });
  return checked.state;
}

/** Files over a page that does nothing with them: the browser would leave fdash and open them. */
function refuseFiles(event: FrameDragEvent): void {
  if (event.defaultPrevented || event.dataTransfer?.types.includes("Files") !== true) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "none";
}

const MODIFIERS = /^(?:Control|Alt|Shift|Meta|OS)(?:Left|Right)$/;

/** The canonical chord of a key press (`Ctrl+Shift+K`, `F3`), the form fdash's `appKeys` use. */
function chordOf(event: FrameKeyEvent): string | null {
  const code = physicalCode(event);
  if (code === "" || MODIFIERS.test(code)) return null;
  const key = /^Key[A-Z]$/.test(code) ? code.slice(3) : /^Digit[0-9]$/.test(code) ? code.slice(5) : code;
  const parts = [
    event.ctrlKey ? "Ctrl" : "",
    event.altKey ? "Alt" : "",
    event.shiftKey ? "Shift" : "",
    event.metaKey ? "Meta" : "",
    key,
  ];
  return parts.filter((part) => part !== "").join("+");
}
