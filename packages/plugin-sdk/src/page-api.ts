import type {
  ErrorBody,
  FRAME_RPC,
  FrameJob,
  FrameRpcMethod,
  HostToFrame,
  JsonValue,
  ViewState,
} from "@fdash-app/contracts";
import type { PageText } from "./text-scans.ts";

export type Init = Extract<HostToFrame, { type: "init" }>;
/** The file a viewer shows: its path, display name and, when known, size and MIME type. */
export type FrameFile = NonNullable<Init["file"]>;
/** A file or folder handed to a page in a tab of its own; `kind` tells a folder from a file. */
export type HandedFile = NonNullable<Init["files"]>[number];
/**
 * A rendition of a file (capability `frame.renditions`): its URL and size bucket, the source
 * image's pixel size and a placeholder, each when fdash has it; no `url` means "show the original".
 */
export type FrameRendition = NonNullable<Init["rendition"]>;
// The schemas have no transforms: what a call sends is what fdash parses.
export type Params<M extends FrameRpcMethod> = ReturnType<(typeof FRAME_RPC)[M]["params"]["parse"]>;
export type Result<M extends FrameRpcMethod> = ReturnType<(typeof FRAME_RPC)[M]["result"]["parse"]>;

/** A refused call: fdash's error code and message. */
export class FrameCallError extends Error {
  readonly code: ErrorBody["code"];
  /** What fdash says about the refusal beyond the code, as names and values. */
  readonly details: ErrorBody["details"];

  constructor(error: ErrorBody) {
    super(error.message);
    this.name = "FrameCallError";
    this.code = error.code;
    this.details = error.details;
  }
}

/** What is around a page now, all of it, whichever part changed ({@link FramePage.onContext}). */
export interface FrameContext {
  readonly locale: string;
  /** As {@link FramePage.device}. */
  readonly device: string;
  /** As {@link FramePage.shown}. */
  readonly shown: boolean;
  /**
   * The plugin's settings, as {@link FramePage.settings} answers them; absent for a plugin that does not
   * use `frame.settings`, and when fdash could not read them.
   */
  readonly settings?: Result<"settings.get">;
}

/** The part of the plugin's store a page reaches ({@link FramePage.kv}). */
export interface PageStore {
  /** `undefined` when nothing is stored under the key. */
  get(key: string): Promise<JsonValue | undefined>;
  /** Any JSON of at most `PAGE_DATA_MAX_BYTES` (64 KiB). */
  set(key: string, value: JsonValue): Promise<void>;
  delete(key: string): Promise<void>;
  /** The keys, sorted; those that start with `prefix` when it is given. */
  list(prefix?: string): Promise<readonly string[]>;
}

/** A plugin page connected to fdash (brief 8.7). */
export interface FramePage {
  readonly pluginId: string;
  /** `viewer`: it shows {@link file}. `tab`: a page of `contributes.pages` in a tab of its own (plugin API 0.6). */
  readonly slot: Init["slot"];
  readonly locale: string;
  /**
   * The kind of device the page was started on (plugin API 0.6.1): `phone`, or `computer`, which is also what an
   * older fdash gives. Treat a name you do not know as a computer. {@link settings} has the values for this
   * device already. A change comes to {@link onContext}.
   */
  readonly device: string;
  /**
   * Whether the page was on the screen when it started, not behind another tab (plugin API 0.6.1; always `true` on
   * an older fdash). A page behind a tab cannot find it out by itself, so one that asks for something again and
   * again stops while {@link onContext} says `false`.
   */
  readonly shown: boolean;
  /** The file a viewer was opened on. */
  readonly file: FrameFile | undefined;
  /**
   * A page in a tab of its own: the files and folders marked when it was opened, else the one under the
   * cursor; empty when there were none. `undefined` when fdash does not have them any more: the page saved
   * a {@link state}, which it gets instead, or fdash was started again before it saved one. Always
   * `undefined` in a viewer.
   */
  readonly files: readonly HandedFile[] | undefined;
  /**
   * The page is in a window of its own (plugin API 0.6), where fdash refuses `invokeCommand` and `openPath` with
   * `UNSUPPORTED` and a message for the user: hide what needs them. It never changes while the page lives.
   */
  readonly detached: boolean;
  /**
   * Capabilities of the frame calls fdash answers beyond protocol 1's first set
   * (`frame.viewer.showing`); empty on an fdash before plugin API 0.4.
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
   * Line numbers of a text file of any size (plugin API 0.6.1, capability `frame.text`, listed in the manifest's
   * `capabilities.uses`): fdash reads the file, the page holds only what it shows. Needs `permissions.fs: "read"`.
   * Keep the answer while the page shows the file. Its calls reject with {@link FrameCallError}: `UNSUPPORTED` on an
   * fdash that does not offer it.
   */
  text(path: FrameFile["path"]): PageText;
  /**
   * Tells fdash the viewer shows another file of its folder now (plugin API 0.4, OQ-12): fdash names the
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
   * The plugin's settings for the user on this kind of device (capability `frame.settings`, listed in the manifest's
   * `capabilities.uses`): the values of the fields that are not secret, a field never saved with
   * its default. Resolves to `undefined` without asking on an fdash that does not offer it. Read
   * them at start; a change made while the page is open comes to {@link onContext}.
   */
  settings(): Promise<Result<"settings.get"> | undefined>;
  /**
   * Changes the named settings of the plugin and answers all of them, as {@link settings} does (plugin API 0.6.1,
   * capability `frame.settings.set`, listed in the manifest's `capabilities.uses`). On a phone the values are for
   * phones, elsewhere for every device where the user set no other. The plugin's other open pages hear of it in
   * {@link onContext}, on every device. Rejects with {@link FrameCallError}: `VALIDATION_ERROR` for a field that is
   * not in `contributes.settings`, is secret or does not take the value (nothing changes then), `UNSUPPORTED` on an
   * fdash that does not offer it.
   */
  saveSettings(values: Params<"settings.set">["values"]): Promise<Result<"settings.set">>;
  /**
   * What a page of this viewer saved for {@link file}, or a page in a tab for its tab, before it was
   * loaded again (after a reload of fdash, say): `undefined` when there is nothing. An older version of the plugin may have saved it, so
   * check its shape.
   */
  readonly state: ViewState | undefined;
  /**
   * Saves where the user is in the file shown now (its page, its zoom), or in a page with a tab of its own,
   * where it takes the place of {@link files}: any JSON of at most
   * `VIEW_STATE_MAX_BYTES` (16 KiB); `null` forgets it. Call it at every change: the SDK sends at most one
   * every 300 ms and the last one always. Pass a function for a state that takes time to work out: the
   * SDK asks it only for a state it sends, also when the page is hidden by then. Does nothing on an fdash that does not offer it (capability
   * `frame.state`). Throws a {@link FrameCallError} for a state that is too large or not JSON.
   */
  saveState(state: ViewState | (() => ViewState)): void;
  /**
   * Starts a task of this plugin (`tasks` of its server code) as a job and answers the job's id (plugin API 0.6,
   * capability `frame.tasks`, listed in the manifest's `capabilities.uses`). `input` is any JSON of at most
   * `TASK_INPUT_MAX_BYTES` (4 MiB); a path in it goes through `taskPath`. `title` is what the job is called on fdash's jobs bar (the plugin's name
   * without one). What becomes of it comes to {@link onJob}. A plan the task answers opens its preview at
   * once while the user is on this page; the task's result reaches the page only through the plugin's store.
   * The job is no part of fdash's list of finished jobs unless it failed. Rejects with
   * {@link FrameCallError}: `UNSUPPORTED` in a window of its own and on an fdash that does not offer it.
   */
  startTask(taskId: string, input: Params<"task.start">["input"], title?: string): Promise<string>;
  /** Asks a task of this plugin to stop; {@link onJob} says when it did. */
  cancelTask(jobId: string): Promise<void>;
  /**
   * Called for every job of this plugin that is new to the page or changed: its tasks, and the jobs of the
   * plans they proposed, once the user confirmed them (the same `planId`). Also called for the jobs fdash
   * still has when the page starts, so a page that was loaded again finds a task by an id it saved
   * ({@link saveState}); a task that ended well is known for about 10 minutes. The first listener gets what
   * came before it. A job another page of this plugin started comes too: go by the id. Nothing comes when
   * the user closes a preview without running its plan.
   */
  onJob(listener: (job: FrameJob) => void): void;
  /**
   * What the plugin stored for the user, the scope `user` of `t.kv` (plugin API 0.6, capability `frame.kv`, listed in the
   * manifest's `capabilities.uses`): how a page gets the results of a task, and keeps what is more than its
   * {@link state}. The keys and limits are those of `t.kv`. Two writers of one key do not hear of each other: the
   * last one wins. Rejects with {@link FrameCallError}: `UNSUPPORTED` on an fdash that does not offer it.
   */
  readonly kv: PageStore;
  /**
   * A page in a tab of its own (capability `frame.drop`, listed in the manifest's `capabilities.uses`): called
   * with the files and folders the user dragged from a list and dropped on the page. They come on top of
   * {@link files}, and one may come twice. What is dropped before the page listens waits for the first
   * listener. An fdash that does not offer it never calls it.
   */
  onFilesDropped(listener: (files: readonly HandedFile[]) => void): void;
  /**
   * Called with the whole context when a part of it changes while the page is open: the language, the
   * plugin's settings, the kind of device, whether the page is shown, or the keys fdash owns, which the SDK
   * follows by itself. So it may be called
   * with values the page has already. An fdash before plugin API 0.6 never calls it.
   */
  onContext(listener: (context: FrameContext) => void): void;
  /** Called when fdash hands the focus to the page. */
  onFocus(listener: () => void): void;
  /** Gives the focus back to fdash (Tab past the page's last control, say). */
  giveBackFocus(): void;
}
