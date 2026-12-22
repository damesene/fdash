import {
  type ErrorBody,
  FRAME_CALL_CAPABILITIES,
  FRAME_PROTOCOL_VERSION,
  FRAME_RPC,
  type FrameRpcMethod,
  FrameToHostSchema,
  formatPathText,
  type HostToFrame,
  type VfsPathDto,
} from "@fdash-app/contracts";
import { chordOf } from "../keymap/chord.ts";

/** A frame call's answer: its result (validated against `FRAME_RPC` before it is sent) or an error. */
export type FrameCallResult =
  { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: ErrorBody };

/** What the frame's calls do (brief 8.7); each is reached only after its params were validated. */
export interface FrameCalls {
  listDirectory(path: VfsPathDto, cursor: string | undefined): Promise<FrameCallResult>;
  stat(path: VfsPathDto): Promise<FrameCallResult>;
  fileUrl(path: VfsPathDto): Promise<FrameCallResult>;
  /** Runs the command on the shown file and answers `null` at once (fire and forget, M5-8). */
  invokeCommand(commandId: string): Promise<FrameCallResult>;
  openPath(path: VfsPathDto): Promise<FrameCallResult>;
  showMessage(level: "info" | "warning" | "error", text: string): Promise<FrameCallResult>;
  /** A viewer shows another file of its folder now (checked by the host before this is reached). */
  showing(path: VfsPathDto): Promise<FrameCallResult>;
}

/** The page's start: what `init` tells it. */
export interface FrameStart {
  readonly pluginId: string;
  readonly slot: "viewer" | "sidePanel";
  readonly theme: Readonly<Record<string, string>>;
  readonly locale: string;
  /** Shortcuts the app owns; the page forwards them (`key`). Canonical chords. */
  readonly appKeys: readonly string[];
  readonly file?: Extract<HostToFrame, { type: "init" }>["file"];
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
  readonly calls: FrameCalls;
  /** Sends a message to the page (the app posts it to the frame's window). */
  readonly post: (message: HostToFrame) => void;
  /** The page forwarded one of the app's keys. */
  readonly onKey: (chord: string) => void;
  /** The page hands focus back to the app. */
  readonly onFocusLeave: () => void;
}

const FILE_METHODS: ReadonlySet<FrameRpcMethod> = new Set(["listDirectory", "stat", "file.url"]);
/** The page's messages that carry the channel's token (frame protocol 2). */
const TOKEN_MESSAGES: ReadonlySet<unknown> = new Set(["rpc.call", "key", "focus.leave"]);

/**
 * fdash's side of a plugin page (brief 8.7, M5 L5), without the DOM: the app hands it every
 * message whose `event.source` is the frame's window, and posts what it sends. Every message is
 * validated (`FrameToHostSchema`), every call's params and result against its `FRAME_RPC` entry;
 * an invalid message is dropped, an invalid call answered with `VALIDATION_ERROR`. File calls need
 * the plugin's `permissions.fs`; `invokeCommand` reaches only the plugin's own commands;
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
  #content: Prefetch | undefined;

  /**
   * A viewer whose plugin reads files asks for the shown file's content URL at once, while the
   * frame loads: `init` carries it when it is there by `ready`, else it answers the page's first
   * `file.url` call for that file. Either way the page fetches without waiting for a round trip
   * of its own (m6-plan item 17).
   */
  constructor(deps: FrameHostDeps) {
    this.#deps = deps;
    const { start, readsFiles, calls } = deps;
    if (readsFiles && start.slot === "viewer" && start.file !== undefined) {
      const prefetch: Prefetch = {
        path: formatPathText(start.file.path),
        answer: calls.fileUrl(start.file.path),
      };
      void prefetch.answer.then((answer) => {
        prefetch.settled = answer;
      });
      this.#content = prefetch;
    }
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
        const fileUrl = this.#preloadedUrl();
        this.#deps.post({
          type: "init",
          protocolVersion: FRAME_PROTOCOL_VERSION,
          token: this.#deps.token,
          pluginId: start.pluginId,
          slot: start.slot,
          theme: { ...start.theme },
          locale: start.locale,
          appKeys: [...start.appKeys],
          ...(start.file === undefined ? {} : { file: start.file }),
          ...(fileUrl === undefined ? {} : { fileUrl }),
          capabilities: Object.values(FRAME_CALL_CAPABILITIES),
        });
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
        if (chord !== null && this.#deps.start.appKeys.includes(chord)) this.#deps.onKey(chord);
        return;
      }
      case "focus.leave":
        this.#deps.onFocusLeave();
        return;
    }
  }

  /** The prefetched content URL when it arrived in time and is valid; then it is used up. */
  #preloadedUrl(): FrameFileUrl | undefined {
    const settled = this.#content?.settled;
    if (settled === undefined || !settled.ok) return undefined;
    this.#content = undefined;
    const checked = FRAME_RPC["file.url"].result.safeParse(settled.value);
    return checked.success ? checked.data : undefined;
  }

  /**
   * The page's first `file.url` for the shown file while the prefetch is unused: its answer (a
   * failed prefetch is asked again). Every other call reaches the core.
   */
  async #fileUrl(path: VfsPathDto): Promise<FrameCallResult> {
    const prefetch = this.#content;
    if (prefetch !== undefined && prefetch.path === formatPathText(path)) {
      this.#content = undefined;
      const answer = await prefetch.answer;
      if (answer.ok) return answer;
    }
    return this.#deps.calls.fileUrl(path);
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

  /** Tells the page it has the focus now. */
  focusEntered(): void {
    if (this.#started && !this.#closed) this.#deps.post({ type: "focus.enter" });
  }

  async #call(id: number, method: FrameRpcMethod, params: unknown): Promise<void> {
    const answer = await this.#answer(method, params);
    if (this.#closed) return;
    if (!answer.ok) {
      this.#deps.post({ type: "rpc.error", id, error: answer.error });
      return;
    }
    const checked = FRAME_RPC[method].result.safeParse(answer.value);
    if (!checked.success) {
      this.#deps.post({
        type: "rpc.error",
        id,
        error: { code: "PROTOCOL_ERROR", message: `fdash answered ${method} with an invalid result` },
      });
      return;
    }
    this.#deps.post({ type: "rpc.result", id, result: checked.data as never });
  }

  async #answer(method: FrameRpcMethod, raw: unknown): Promise<FrameCallResult> {
    const parsed = FRAME_RPC[method].params.safeParse(raw);
    if (!parsed.success) return failure("VALIDATION_ERROR", `Invalid params of ${method}`);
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
        const opened = this.#deps.start.slot === "viewer" ? this.#deps.start.file?.path : undefined;
        if (opened === undefined) return failure("PERMISSION_DENIED", "Only a viewer shows a file");
        if (!inFolderOf(path, opened)) {
          return failure("PERMISSION_DENIED", "A viewer shows only files of the folder it was opened in");
        }
        return calls.showing(path);
      }
    }
  }
}

type FrameFileUrl = Extract<HostToFrame, { type: "init" }>["fileUrl"] & object;

/** A content URL asked for before the page asked (m6-plan item 17), and its answer once it came. */
interface Prefetch {
  /** The file's path, as text. */
  readonly path: string;
  readonly answer: Promise<FrameCallResult>;
  settled?: FrameCallResult;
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

/**
 * The theme tokens a plugin page gets (brief 8.7): colours by role, fonts, sizes and radii, so a
 * page can look like fdash in light and dark, compact and comfortable. Palette tokens stay private.
 */
export const FRAME_THEME_TOKENS: readonly string[] = [
  "--fd-fg",
  "--fd-muted-fg",
  "--fd-surface",
  "--fd-list-bg",
  "--fd-header-bg",
  "--fd-border",
  "--fd-accent",
  "--fd-accent-fg",
  "--fd-danger",
  "--fd-danger-fg",
  "--fd-hover-bg",
  "--fd-selected-bg",
  "--fd-selected-fg",
  "--fd-notice-bg",
  "--fd-font-sans",
  "--fd-font-mono",
  "--fd-font-size",
  "--fd-space",
  "--fd-radius-sm",
  "--fd-radius-md",
  "--fd-control-height",
  "--fd-row-height",
];
