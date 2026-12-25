import {
  checkViewState,
  type ErrorBody,
  FormValuesSchema,
  FRAME_CALL_CAPABILITIES,
  FRAME_PROTOCOL_VERSION,
  FRAME_RPC,
  type FrameRpcMethod,
  FrameToHostSchema,
  formatPathText,
  type HostToFrame,
  preloadedRenditionFits,
  type VfsPathDto,
  type ViewState,
} from "@fdash-app/contracts";
import { chordOf } from "../keymap/chord.ts";
import { fittedRendition } from "./fitted-rendition.ts";
import type { FrameCallResult, FrameCalls } from "./frame-calls.ts";
import { Prefetched } from "./frame-prefetch.ts";

type Init = Extract<HostToFrame, { type: "init" }>;
type FrameFiles = readonly NonNullable<Init["files"]>[number][];

/** The page's start: what `init` tells it. */
export interface FrameStart {
  readonly pluginId: string;
  readonly slot: Init["slot"];
  readonly theme: Readonly<Record<string, string>>;
  readonly locale: string;
  /** Shortcuts the app owns; the page forwards them (`key`). Canonical chords. */
  readonly appKeys: readonly string[];
  readonly file?: Init["file"];
  /** Slot `tab`: what was marked when the page was opened; absent when that is not known any more. */
  readonly files?: FrameFiles;
  /** What the viewer saved for `file`, or the page of a tab for its tab, before (`state.save`). */
  readonly state?: ViewState;
  /** The page is in a window of its own. */
  readonly detached?: true;
}

/** What may change while the page is open: the language, the app's keys, the plugin's settings. */
export interface FrameContext extends Pick<FrameStart, "locale" | "appKeys"> {
  /** Absent when the app does not know them: the host reads them for a plugin that uses them. */
  readonly settings?: Readonly<Record<string, unknown>>;
}

export interface FrameHostDeps {
  readonly start: FrameStart;
  /**
   * The channel's random per-page token (frame protocol 2, M5-7), from the app's frame connection:
   * sent in `init`, required on every later message from the page.
   */
  readonly token: string;
  /** The plugin's manifest grants `permissions.fs: "read"`: file calls are allowed. */
  readonly readsFiles: boolean;
  /**
   * The plugin uses `frame.settings`: its settings are read while the frame loads, for the page's first
   * call, and are part of what the page hears when its context changes.
   */
  readonly usesSettings?: boolean;
  /**
   * The frame's CSS size and the device pixel ratio, given when the plugin uses
   * `frame.renditions`: a viewer's host asks for the shown file's rendition fitted to it while the
   * frame loads (`defaultFittedEdge`, the shared rule).
   */
  readonly renditionFrame?: {
    readonly width: number;
    readonly height: number;
    readonly devicePixelRatio: number;
  };
  readonly calls: FrameCalls;
  /** Sends a message to the page (the app posts it to the frame's window). */
  readonly post: (message: HostToFrame) => void;
  /** The page forwarded one of the app's keys. */
  readonly onKey: (chord: string) => void;
  /** The page hands focus back to the app. */
  readonly onFocusLeave: () => void;
}

const FILE_METHODS: ReadonlySet<FrameRpcMethod> = new Set([
  "listDirectory",
  "stat",
  "file.url",
  "rendition.url",
]);
/** The page's messages that carry the channel's token (frame protocol 2). */
const TOKEN_MESSAGES: ReadonlySet<unknown> = new Set(["rpc.call", "key", "focus.leave"]);

/**
 * fdash's side of a plugin page (brief 8.7, M5 L5), without the DOM: the app hands it every
 * message whose `event.source` is the frame's window, and posts what it sends. Every message is
 * validated (`FrameToHostSchema`), every call's params and result against its `FRAME_RPC` entry;
 * an invalid message is dropped, an invalid call answered with `VALIDATION_ERROR`. File calls need
 * the plugin's `permissions.fs` and answer viewers only: a page in a tab of its own hands its files to a
 * task of its plugin; `invokeCommand` reaches only the plugin's own commands;
 * `viewer.showing` is taken only from a viewer and only for a file of the folder it was opened in
 * (OQ-12). Keys are forwarded only when the app announced them in `init`.
 *
 * One page, one `ready`: nothing but `ready` is taken before it, and a second `ready` means the
 * frame now shows another document (it navigated, perhaps to a third-party page a link led to), so
 * the host closes and answers nothing more; a benign plugin's rights never pass to that page
 * (M5-7). The navigated page need not say `ready` and can call before the frame's `load` event, so
 * the channel is bound to the first page by a token: `init` carries it, every later message must
 * carry it, and a frame message without it (or with another) closes the host. The app also closes
 * the channel when the frame loads a second time.
 */
export class FrameHost {
  readonly #deps: FrameHostDeps;
  #started = false;
  #closed = false;
  /** The viewer's content URL, asked for while the frame loads; used once (m6-plan item 17). */
  readonly #content: Prefetched | undefined;
  /** The viewer's rendition, asked for while the frame loads; used once (ADR-0034, viewer use). */
  readonly #rendition: Prefetched | undefined;
  /** The plugin's settings, read while the frame loads; used once. */
  #settings: Promise<FrameCallResult> | undefined;
  /** Counts the changes of the context: only the newest is told. */
  #change = 0;
  /** Dropped on the page before it said `ready`: told right after `init`. */
  #dropped: FrameFiles = [];
  /** The language and keys as the page knows them, or will from `init`. */
  #context: Pick<FrameStart, "locale" | "appKeys">;

  /**
   * A viewer whose plugin reads files asks for the shown file's content URL at once, while the
   * frame loads, and its rendition at the frame's size when the plugin uses `frame.renditions`:
   * `init` carries them when they are there by `ready`, else they answer the page's first call
   * for that file. Either way the page fetches without waiting for a round trip of its own
   * (m6-plan item 17) and shows the placeholder at once.
   */
  constructor(deps: FrameHostDeps) {
    this.#deps = deps;
    this.#context = deps.start;
    const { start, readsFiles, calls, renditionFrame } = deps;
    const file = readsFiles && start.slot === "viewer" ? start.file : undefined;
    this.#content = file === undefined ? undefined : new Prefetched(file.path, calls.fileUrl(file.path));
    this.#rendition =
      file === undefined || renditionFrame === undefined
        ? undefined
        : new Prefetched(file.path, fittedRendition(calls, file.path, renditionFrame));
    this.#settings = deps.usesSettings === true ? calls.settings() : undefined;
  }

  /** Whether the page said `ready` and got `init`. */
  get started(): boolean {
    return this.#started;
  }

  /** Whether the host stopped answering (a second `ready`). */
  get closed(): boolean {
    return this.#closed;
  }

  /** A message from the frame's window; anything that is not a valid frame message is ignored. */
  receive(data: unknown): void {
    if (this.#closed) return;
    if (this.#started && this.#foreign(data)) {
      this.#closed = true;
      return;
    }
    const parsed = FrameToHostSchema.safeParse(data);
    if (!parsed.success) return;
    const message = parsed.data;
    if (message.type !== "ready" && !this.#started) return;
    switch (message.type) {
      case "ready": {
        if (this.#started) {
          this.#closed = true;
          return;
        }
        this.#started = true;
        const { start } = this.#deps;
        // Prefetched answers that came in time, valid as their calls answer them; used up here.
        const fileUrl = valid(FRAME_RPC["file.url"].result.safeParse(this.#content?.takeSettled()));
        const rendition = valid(FRAME_RPC["rendition.url"].result.safeParse(this.#rendition?.takeSettled()));
        this.#deps.post({
          type: "init",
          protocolVersion: FRAME_PROTOCOL_VERSION,
          token: this.#deps.token,
          pluginId: start.pluginId,
          slot: start.slot,
          theme: { ...start.theme },
          locale: this.#context.locale,
          appKeys: [...this.#context.appKeys],
          ...(start.file === undefined ? {} : { file: start.file }),
          ...(start.files === undefined ? {} : { files: [...start.files] }),
          ...(start.state === undefined ? {} : { state: start.state }),
          ...(start.detached === undefined ? {} : { detached: start.detached }),
          ...(fileUrl === undefined ? {} : { fileUrl }),
          ...(rendition === undefined ? {} : { rendition }),
          capabilities: Object.values(FRAME_CALL_CAPABILITIES),
        });
        this.filesDropped(this.#dropped);
        return;
      }
      case "rpc.call":
        void this.#call(message.id, message.method, message.params);
        return;
      case "key": {
        const chord = chordOf({
          code: message.code,
          key: "",
          ctrlKey: message.ctrl,
          altKey: message.alt,
          shiftKey: message.shift,
          metaKey: message.meta,
        });
        if (chord !== null && this.#context.appKeys.includes(chord)) this.#deps.onKey(chord);
        return;
      }
      case "focus.leave":
        this.#deps.onFocusLeave();
        return;
    }
  }

  /**
   * The page's first `file.url` for the shown file while the prefetch is unused: its answer (a
   * failed prefetch is asked again). Every other call reaches the core.
   */
  async #fileUrl(path: VfsPathDto): Promise<FrameCallResult> {
    const value = await this.#content?.take(path);
    return value === undefined ? this.#deps.calls.fileUrl(path) : { ok: true, value };
  }

  /**
   * The page's first `rendition.url` for the shown file while the prefetch is unused: its answer
   * when `preloadedRenditionFits` (none at all, one at least as large as asked, or one sized to
   * the source fitted in the frame); else the core is asked.
   */
  async #renditionUrl(path: VfsPathDto, edge: number): Promise<FrameCallResult> {
    const value = await this.#rendition?.take(path, (answer) =>
      preloadedRenditionFits(answer as Parameters<typeof preloadedRenditionFits>[0], edge),
    );
    return value === undefined ? this.#deps.calls.rendition(path, edge) : { ok: true, value };
  }

  /** A frame message after `ready` that lacks this page's token: another document sent it. */
  #foreign(data: unknown): boolean {
    if (typeof data !== "object" || data === null) return false;
    const { type, token } = data as { readonly type?: unknown; readonly token?: unknown };
    return TOKEN_MESSAGES.has(type) && token !== this.#deps.token;
  }

  /** Sends the theme again (it changed). */
  theme(theme: Readonly<Record<string, string>>): void {
    if (this.#started && !this.#closed) this.#deps.post({ type: "theme", theme: { ...theme } });
  }

  /**
   * The language, the app's keys or the plugin's settings changed: the page is told all of them as they
   * are now. A page that did not start yet gets the new language and keys in `init` and reads the
   * settings itself.
   */
  contextChanged({ locale, appKeys, settings }: FrameContext): void {
    this.#context = { locale, appKeys };
    if (!this.#started) {
      this.#settings = undefined;
      return;
    }
    void this.#tellContext({ locale, appKeys, ...(settings === undefined ? {} : { settings }) });
  }

  async #tellContext({ locale, appKeys, settings }: FrameContext): Promise<void> {
    this.#change += 1;
    const change = this.#change;
    let values: unknown;
    if (this.#deps.usesSettings === true) {
      values = settings;
      if (values === undefined) {
        const read = await this.#deps.calls.settings();
        values = read.ok ? read.value : undefined;
      }
    }
    // The message is the whole context, so a newer one says all of this one too.
    if (this.#closed || change !== this.#change) return;
    const known = valid(FormValuesSchema.safeParse(values));
    this.#deps.post({
      type: "context.changed",
      locale,
      appKeys: [...appKeys],
      ...(known === undefined ? {} : { settings: known }),
    });
  }

  /** Files and folders were dropped on the page (capability `frame.drop`). */
  filesDropped(files: FrameFiles): void {
    if (!this.#started) this.#dropped = [...this.#dropped, ...files];
    else if (!this.#closed && files.length > 0) this.#deps.post({ type: "files.dropped", files: [...files] });
  }

  /** Tells the page it has the focus now. */
  focusEntered(): void {
    if (this.#started && !this.#closed) this.#deps.post({ type: "focus.enter" });
  }

  /** Answers a call, whatever happens: a page waits for every one. */
  async #call(id: number, method: FrameRpcMethod, params: unknown): Promise<void> {
    let answer: FrameCallResult;
    try {
      answer = checkedAnswer(method, await this.#answer(method, params));
    } catch {
      answer = failure("IO_ERROR", `${method} failed`);
    }
    if (this.#closed) return;
    this.#deps.post(
      answer.ok
        ? { type: "rpc.result", id, result: answer.value as never }
        : { type: "rpc.error", id, error: answer.error },
    );
  }

  async #answer(method: FrameRpcMethod, raw: unknown): Promise<FrameCallResult> {
    const parsed = FRAME_RPC[method].params.safeParse(raw);
    if (!parsed.success) return failure("VALIDATION_ERROR", `Invalid params of ${method}`);
    const { slot } = this.#deps.start;
    if (FILE_METHODS.has(method) && slot === "tab") {
      return failure("UNSUPPORTED", "A page in a tab of its own does not read files: hand them to a task");
    }
    if (FILE_METHODS.has(method) && !this.#deps.readsFiles) {
      return failure("PERMISSION_DENIED", "This plugin may not read files");
    }
    const { calls } = this.#deps;
    const params = parsed.data as Record<string, unknown>;
    switch (method) {
      case "listDirectory":
        return calls.listDirectory(params.path as VfsPathDto, params.cursor as string | undefined);
      case "stat":
        return calls.stat(params.path as VfsPathDto);
      case "file.url":
        return this.#fileUrl(params.path as VfsPathDto);
      case "invokeCommand": {
        const commandId = params.commandId as string;
        if (!commandId.startsWith(`${this.#deps.start.pluginId}.`)) {
          return failure("PERMISSION_DENIED", "A page may run only its own plugin's commands");
        }
        return calls.invokeCommand(commandId);
      }
      case "openPath":
        return calls.openPath(params.path as VfsPathDto);
      case "showMessage":
        return calls.showMessage(params.level as "info" | "warning" | "error", params.text as string);
      case "viewer.showing": {
        const path = params.path as VfsPathDto;
        const opened = slot === "viewer" ? this.#deps.start.file?.path : undefined;
        if (opened === undefined) return failure("PERMISSION_DENIED", "Only a viewer shows a file");
        if (!inFolderOf(path, opened)) {
          return failure("PERMISSION_DENIED", "A viewer shows only files of the folder it was opened in");
        }
        return calls.showing(path);
      }
      case "rendition.url":
        return this.#renditionUrl(params.path as VfsPathDto, params.edge as number);
      case "settings.get": {
        const read = this.#settings ?? calls.settings();
        this.#settings = undefined;
        return read;
      }
      case "state.save": {
        const path = params.path as VfsPathDto | undefined;
        if ((path === undefined) !== (slot === "tab")) {
          return failure(
            "VALIDATION_ERROR",
            "A viewer saves the state of a file, a page in a tab that of its tab",
          );
        }
        const checked = checkViewState(params.state);
        return checked.ok
          ? calls.saveState(path, checked.state)
          : failure("VALIDATION_ERROR", checked.problem);
      }
    }
  }
}

/** An answer of the app as the page gets it: a result only of the call's shape. */
function checkedAnswer(method: FrameRpcMethod, answer: FrameCallResult): FrameCallResult {
  if (!answer.ok) return answer;
  const checked = FRAME_RPC[method].result.safeParse(answer.value);
  return checked.success
    ? { ok: true, value: checked.data }
    : failure("PROTOCOL_ERROR", `fdash answered ${method} with an invalid result`);
}

/** A parsed value, or `undefined` when it did not parse (nothing was there, or it was invalid). */
function valid<T>(parsed: { readonly success: true; readonly data: T } | { readonly success: false }) {
  return parsed.success ? parsed.data : undefined;
}

/** Whether `path` names a file in the folder holding `file` (same root, mount and parent). */
function inFolderOf(path: VfsPathDto, file: VfsPathDto): boolean {
  const parent = (of: VfsPathDto) => formatPathText({ ...of, segments: of.segments.slice(0, -1) });
  return (
    path.segments.length > 0 && path.segments.length === file.segments.length && parent(path) === parent(file)
  );
}

function failure(code: ErrorBody["code"], message: string): FrameCallResult {
  return { ok: false, error: { code, message } };
}
