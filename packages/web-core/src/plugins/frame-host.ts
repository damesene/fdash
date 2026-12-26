import {
  type FormValuesDto,
  FormValuesSchema,
  FRAME_CALL_CAPABILITIES,
  FRAME_PROTOCOL_VERSION,
  type FrameJob,
  type FrameRpcMethod,
  FrameToHostSchema,
} from "@fdash-app/contracts";
import { chordOf } from "../keymap/chord.ts";
import { FrameAnswers } from "./frame-answers.ts";
import type { FrameContext, FrameFiles, FrameHostDeps, FrameSituation } from "./frame-host-deps.ts";
import { FrameJobs } from "./frame-jobs.ts";

/** The page's messages that carry the channel's token (frame protocol 2). */
const TOKEN_MESSAGES: ReadonlySet<unknown> = new Set(["rpc.call", "key", "focus.leave"]);
/** The calls whose answer is all of the plugin's settings. */
const SETTINGS_METHODS: ReadonlySet<FrameRpcMethod> = new Set(["settings.get", "settings.set"]);

/**
 * fdash's side of a plugin page (brief 8.7, M5 L5), without the DOM: the app hands it every
 * message whose `event.source` is the frame's window, and posts what it sends. Every message is
 * validated (`FrameToHostSchema`), every call's params and result against its `FRAME_RPC` entry;
 * an invalid message is dropped, an invalid call answered with `VALIDATION_ERROR` ({@link FrameAnswers}
 * says which calls a page may make). Keys are forwarded only when the app announced them in `init`.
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
  readonly #answers: FrameAnswers;
  readonly #jobs: FrameJobs;
  /** Counts the changes of the context: only the newest is told. */
  #change = 0;
  /** Dropped on the page before it said `ready`: told right after `init`. */
  #dropped: FrameFiles = [];
  /** The page's situation as it is now; `init` tells it. */
  #situation: FrameSituation;
  /** The situation and the settings as the page heard them last (JSON): it is told only of a difference. */
  #told: { readonly situation?: string; readonly settings?: string } = {};

  constructor(deps: FrameHostDeps) {
    this.#deps = deps;
    this.#situation = situationOf(deps.start);
    this.#jobs = new FrameJobs(
      (job) => deps.post({ type: "job.changed", job }),
      (jobId) => deps.calls.findJob(jobId),
    );
    this.#answers = new FrameAnswers(deps, this.#jobs);
  }

  /** Whether the page said `ready` and got `init`. */
  get started(): boolean {
    return this.#started;
  }

  /** Whether the host stopped answering (a second `ready`, or `close`). */
  get closed(): boolean {
    return this.#closed;
  }

  /** The page is gone or is another one now: it hears nothing more. */
  close(): void {
    this.#closed = true;
    this.#jobs.close();
  }

  /** A message from the frame's window; anything that is not a valid frame message is ignored. */
  receive(data: unknown): void {
    if (this.#closed) return;
    if (this.#started && this.#foreign(data)) {
      this.close();
      return;
    }
    const parsed = FrameToHostSchema.safeParse(data);
    if (!parsed.success) return;
    const message = parsed.data;
    if (message.type !== "ready" && !this.#started) return;
    switch (message.type) {
      case "ready": {
        if (this.#started) {
          this.close();
          return;
        }
        this.#started = true;
        const { start } = this.#deps;
        this.#told = { situation: JSON.stringify(this.#situation) };
        this.#deps.post({
          type: "init",
          protocolVersion: FRAME_PROTOCOL_VERSION,
          token: this.#deps.token,
          pluginId: start.pluginId,
          slot: start.slot,
          theme: { ...start.theme },
          ...messageOf(this.#situation),
          ...(start.file === undefined ? {} : { file: start.file }),
          ...(start.files === undefined ? {} : { files: [...start.files] }),
          ...(start.state === undefined ? {} : { state: start.state }),
          ...(start.detached === undefined ? {} : { detached: start.detached }),
          ...this.#answers.ready(),
          capabilities: [...new Set(Object.values(FRAME_CALL_CAPABILITIES))],
        });
        this.filesDropped(this.#dropped);
        this.#jobs.start();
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
        if (chord !== null && this.#situation.appKeys.includes(chord)) this.#deps.onKey(chord);
        return;
      }
      case "focus.leave":
        this.#deps.onFocusLeave();
        return;
    }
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
   * The page's situation (language, the app's keys, device, shown or not) or the plugin's settings changed: the
   * page is told all of them as they are now, unless it knows them. A page that did not start yet gets the new
   * situation in `init` and asks for the settings itself.
   */
  contextChanged(context: FrameContext): void {
    this.#situation = situationOf(context);
    const settings = valid(FormValuesSchema.safeParse(context.settings));
    if (this.#started) void this.#tellContext(settings);
    else this.#answers.settingsChanged(settings);
  }

  async #tellContext(settings: FormValuesDto | undefined): Promise<void> {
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
    const situation = JSON.stringify(this.#situation);
    const told = this.#told;
    this.#told = { situation, ...(known === undefined ? {} : { settings: JSON.stringify(known) }) };
    if (told.situation === situation && told.settings === this.#told.settings) return;
    this.#deps.post({
      type: "context.changed",
      ...messageOf(this.#situation),
      ...(known === undefined ? {} : { settings: known }),
    });
  }

  /** The jobs of the page's plugin as they are now (`frameJobs`): the page hears of what changed. */
  jobsChanged(jobs: readonly FrameJob[]): void {
    this.#jobs.changed(jobs);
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
    const answer = await this.#answers.answer(method, params);
    if (this.#closed) return;
    if (answer.ok && this.#deps.usesSettings === true && SETTINGS_METHODS.has(method)) {
      this.#told = { ...this.#told, settings: JSON.stringify(answer.value) };
    }
    this.#deps.post(
      answer.ok
        ? { type: "rpc.result", id, result: answer.value as never }
        : { type: "rpc.error", id, error: answer.error },
    );
    if (answer.ok && method === "task.start") this.#jobs.known((answer.value as { jobId: string }).jobId);
  }
}

function situationOf({ locale, appKeys, device, shown }: FrameSituation): FrameSituation {
  return { locale, appKeys, device, shown };
}

function messageOf(situation: FrameSituation) {
  return { ...situation, appKeys: [...situation.appKeys] };
}

/** A parsed value, or `undefined` when it did not parse (nothing was there, or it was invalid). */
function valid<T>(parsed: { readonly success: true; readonly data: T } | { readonly success: false }) {
  return parsed.success ? parsed.data : undefined;
}
