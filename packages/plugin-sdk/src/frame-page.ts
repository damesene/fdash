import {
  checkTaskInput,
  checkViewState,
  FRAME_CALL_CAPABILITIES,
  FRAME_PROTOCOL_VERSION,
  FRAME_RPC,
  type FrameRpcMethod,
  type FrameToHost,
  HostToFrameSchema,
  parseFrameRpcParams,
  physicalCode,
  preloadedRenditionFits,
  type ViewState,
} from "@fdash-app/contracts";
import type { FrameDragEvent, FrameKeyEvent, FrameWindow } from "./frame-window.ts";
import {
  FrameCallError,
  type FrameContext,
  type FrameFile,
  type FramePage,
  type HandedFile,
  type Init,
  type Params,
  type Result,
} from "./page-api.ts";
import { PageJobs } from "./page-jobs.ts";
import { pageStore } from "./page-store.ts";
import { pageText } from "./page-text.ts";
import { StateSaver } from "./state-saver.ts";

/**
 * How long a call waits for fdash's answer: fdash answers within seconds or not at all (the
 * server restarted, the connection dropped), and a page shows an error with Retry rather than
 * waiting forever (m6-plan item 16).
 */
export const FRAME_CALL_TIMEOUT_MS = 20_000;

interface Pending {
  readonly method: FrameRpcMethod;
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
  readonly timer: unknown;
}

/**
 * Connects a plugin page to fdash: says `ready`, waits for `init`, applies the theme (`--fd-*`
 * custom properties on the root element) and keeps it current, forwards the keys fdash owns
 * (Escape closes a viewer, and is the page's in a tab of its own), refuses files dropped on the page unless the page takes them (the browser
 * would open the file instead of fdash) and validates every message: only those from the parent window, of the
 * protocol's shape, and results of the method called. Every message after `ready` carries the
 * token fdash sent in `init` (frame protocol 2).
 */
export function connect(view: FrameWindow): Promise<FramePage> {
  const post = (message: FrameToHost) =>
    (view.parent as { postMessage(message: unknown, target: string): void }).postMessage(message, "*");
  const pending = new Map<number, Pending>();
  const dropListeners: ((files: readonly HandedFile[]) => void)[] = [];
  /** Dropped before the page listens. */
  let dropped: readonly HandedFile[] = [];
  const contextListeners: ((context: FrameContext) => void)[] = [];
  const focusListeners: (() => void)[] = [];
  const jobs = new PageJobs();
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
          const context = {
            locale,
            ...situationOf(message),
            ...(settings === undefined ? {} : { settings }),
          };
          for (const listener of contextListeners) listener(context);
          return;
        }
        case "job.changed":
          jobs.changed(message.job);
          return;
        case "files.dropped":
          if (dropListeners.length === 0) dropped = [...dropped, ...message.files];
          for (const listener of dropListeners) listener(message.files);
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
    const offered = (method: keyof typeof FRAME_CALL_CAPABILITIES) => {
      if (capabilities.includes(FRAME_CALL_CAPABILITIES[method])) return;
      throw new FrameCallError({ code: "UNSUPPORTED", message: `This fdash does not offer ${method}` });
    };
    /** The file the page shows now: a state is of that one. */
    let shownPath = init.file?.path;
    const states = new StateSaver(
      view,
      (state) => {
        if (shownPath === undefined && init.slot !== "tab") return;
        const of = shownPath === undefined ? {} : { path: shownPath };
        // Refused only when fdash is gone or cannot keep it: nothing the page could do about it.
        call("state.save", { ...of, state }).catch(() => undefined);
      },
      init.state,
    );
    shows = (path) => {
      // The state of a page in a tab of its own is the tab's, whatever file it speaks of.
      if (init.slot === "tab") return;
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
      ...situationOf(init),
      file: init.file,
      files: init.files,
      detached: init.detached === true,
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
      text: (path) => pageText(view, call, offered, path),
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
      saveSettings: async (values) => {
        offered("settings.set");
        return call("settings.set", { values });
      },
      state: init.state,
      saveState: (state) => {
        const checked = typeof state === "function" ? () => usableState(state()) : usableState(state);
        if (!capabilities.includes(FRAME_CALL_CAPABILITIES["state.save"])) return;
        states.save(typeof checked === "function" ? checked : () => checked);
      },
      startTask: async (taskId, input, title) => {
        offered("task.start");
        const checked = checkTaskInput(input);
        if (!checked.ok) throw new FrameCallError({ code: "VALIDATION_ERROR", message: checked.problem });
        const named = title === undefined ? {} : { title };
        const { jobId } = await call("task.start", { taskId, input: checked.value, ...named });
        return jobId;
      },
      cancelTask: async (jobId) => {
        offered("task.cancel");
        await call("task.cancel", { jobId });
      },
      kv: pageStore(call, offered),
      onJob: (listener) => jobs.listen(listener),
      onFilesDropped: (listener) => {
        dropListeners.push(listener);
        const waiting = dropped;
        dropped = [];
        if (waiting.length > 0) listener(waiting);
      },
      onContext: (listener) => contextListeners.push(listener),
      onFocus: (listener) => focusListeners.push(listener),
      giveBackFocus: () => post({ type: "focus.leave", token: pageToken }),
    };
  }
}

/** What an fdash before plugin API 0.6.1 does not say: a computer, and a page in sight. */
function situationOf({ device = "computer", shown = true }: Pick<Init, "device" | "shown">) {
  return { device, shown };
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
