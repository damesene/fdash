import type {
  ErrorBody,
  FormValuesDto,
  FrameJob,
  JsonValue,
  VfsPathDto,
  ViewState,
} from "@fdash-app/contracts";

/** A frame call's answer: its result (validated against `FRAME_RPC` before it is sent) or an error. */
export type FrameCallResult =
  { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: ErrorBody };

/** Why a page's call opened no tab; the user was told as well. */
export const PANEL_FULL: ErrorBody = {
  code: "CONFLICT",
  message: "The panel holds the most tabs it may: close one first",
};

/** Why a page's command did not run: a page the user is not in must not open dialogs (ADR-0045). */
export const NOT_IN_PAGE: ErrorBody = {
  code: "CONFLICT",
  message: "The user is not in this page now: run the command when they press something in it",
};

/** A task a page starts, and what its job is called. */
export interface FrameTask {
  readonly taskId: string;
  readonly input: JsonValue;
  readonly title?: string;
}

/** What the core says of one job: its state, that it has no such job, or nothing (it was not reached). */
export type FoundJob = FrameJob | "gone" | "unknown";

/** What the frame's calls do (brief 8.7); each is reached only after its params were validated. */
export interface FrameCalls {
  listDirectory(path: VfsPathDto, cursor: string | undefined): Promise<FrameCallResult>;
  stat(path: VfsPathDto): Promise<FrameCallResult>;
  fileUrl(path: VfsPathDto): Promise<FrameCallResult>;
  /** A URL for asking about the text of the file (`text.url`, ADR-0051). */
  textUrl(path: VfsPathDto): Promise<FrameCallResult>;
  /** Runs the command on the shown file and answers `null` at once (fire and forget, M5-8). */
  invokeCommand(commandId: string): Promise<FrameCallResult>;
  openPath(path: VfsPathDto): Promise<FrameCallResult>;
  showMessage(level: "info" | "warning" | "error", text: string): Promise<FrameCallResult>;
  /** A viewer shows another file of its folder now (checked by the host before this is reached). */
  showing(path: VfsPathDto): Promise<FrameCallResult>;
  /**
   * A rendition of the file for an image `edge` device pixels long (ADR-0034, viewer use); with
   * `facts`, the core makes the file's smallest rendition first when it knows no placeholder.
   */
  rendition(path: VfsPathDto, edge: number, facts?: boolean): Promise<FrameCallResult>;
  /** The page's plugin's settings for the user on this device, secrets left out (`settings.get`). */
  settings(): Promise<FrameCallResult>;
  /**
   * Changes settings of the page's plugin for this kind of device and answers all of them, as {@link settings} does
   * (`settings.set`); a field that is not declared or is a secret is refused and nothing changes.
   */
  saveSettings(values: FormValuesDto): Promise<FrameCallResult>;
  /**
   * Keeps where the user is in `path`, the file a viewer shows; `undefined`: in a page with a tab of its own
   * (the state was checked before this is reached).
   */
  saveState(path: VfsPathDto | undefined, state: ViewState): Promise<FrameCallResult>;
  /** Starts a task of the page's plugin (`task.start`; the input was checked before this is reached). */
  startTask(task: FrameTask): Promise<FrameCallResult>;
  /** Asks a job to stop that the host knows as a task of the page's plugin. */
  cancelTask(jobId: string): Promise<FrameCallResult>;
  /** Asks the core for a job of the page's plugin; for the host itself, no page can call it. */
  findJob(jobId: string): Promise<FoundJob>;
  /** What the page's plugin stored for the user (`frame.kv`); the core knows whether the plugin may. */
  readonly data: {
    get(key: string): Promise<FrameCallResult>;
    /** The value was checked before this is reached. */
    set(key: string, value: JsonValue): Promise<FrameCallResult>;
    delete(key: string): Promise<FrameCallResult>;
    list(prefix: string | undefined): Promise<FrameCallResult>;
  };
}
