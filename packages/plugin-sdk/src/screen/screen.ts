import type { FrameJob, JsonValue, pluginRuntime, ScreenMessage } from "@fdash-app/contracts";
import type { Handled, Parts } from "./part.ts";
import type { ScreenTask } from "./screen-tasks.ts";

/** A file or folder handed to the screen. */
export interface ScreenItem {
  /** Says which file it is: for `rowKey` and to compare. `fileKey(path)` answers the same. */
  readonly key: string;
  /** As the tasks and plans of the plugin take it. */
  readonly path: pluginRuntime.VfsPath;
  readonly displayName: string;
  readonly kind: "file" | "directory" | "symlink" | "other";
}

/** The plugin's data for this user, the same that its tasks have as `t.kv` with the scope `user`. */
export interface ScreenKv {
  /** `undefined` when nothing is stored. */
  get(key: string): Promise<JsonValue | undefined>;
  /** `otherwise` when nothing is stored, or something of another kind (a text, a number, a list, an object). */
  get<T>(key: string, otherwise: T): Promise<T>;
  /** Any JSON. */
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  /** The keys, sorted, only those that begin with `prefix` when there is one. */
  list(prefix?: string): Promise<string[]>;
}

/**
 * `shown`: its preview is open. `waiting`: it waits at its job until the user looks. `closed`: the user put the preview away.
 * `started`: they agreed, and a job of its own runs it (`onJob`).
 */
export type PlanState = Extract<ScreenMessage, { type: "plan" }>["state"];

/** What fdash gives a screen. The view is drawn again after each of its answers. */
export interface ScreenContext {
  /**
   * What was marked when the screen was opened, else the item under the cursor. `undefined` when fdash does not know it
   * any more: it forgets the files when it is started again.
   */
  readonly files: readonly ScreenItem[] | undefined;
  /** The language of fdash, such as `en`. */
  readonly locale: string;
  /**
   * An object that is there again when the screen is opened again, after a restart of the plugin or of fdash. It has the
   * properties of `beginning` until something was saved. Change its properties as you like: fdash saves them. JSON of at
   * most 16 KiB; what is large belongs into `kv`.
   */
  savedState<T extends object>(beginning: T): T;
  readonly kv: ScreenKv;
  /** The plugin's settings, secrets included. */
  settings(): Promise<JsonValue>;
  /** Starts a task of the plugin; `input` is any JSON, `title` what the job is called. */
  startTask(taskId: string, input?: unknown, title?: string): Promise<ScreenTask>;
  /**
   * Starts a task and waits until it ended well; it rejects with the reason when it did not. For a task whose progress the
   * screen need not show: the jobs bar does, and the button is busy.
   */
  runTask(taskId: string, input?: unknown, title?: string): Promise<void>;
  /**
   * A task that was started before the screen was opened again, by its `jobId`. When fdash does not know it any more it has
   * ended, with an error that says so.
   */
  followTask(jobId: string, title?: string): ScreenTask;
  /** Cancels a task by its `jobId`, one of an earlier opening too. The job of a plan is the user's to cancel. */
  cancelTask(jobId: string): Promise<void>;
  /** All jobs of the plugin, tasks and plans: how they are now, then each change. */
  onJob(listener: (job: FrameJob) => void): void;
  /** Opens the settings of the plugin for the user, at one setting when it is named. */
  openSettings(property?: string): Promise<void>;
  /** The user changed the settings; read them again. */
  onSettingsChanged(listener: () => Handled): void;
  /** Puts the cursor on a file in the other panel, or with `open` opens it in its viewer. The plugin has to be allowed to read it. */
  showFile(path: ScreenItem["path"], options?: { readonly open?: boolean }): Promise<void>;
  /** The user chooses files and folders in fdash; an empty list when they chose none. */
  chooseFiles(title?: string): Promise<readonly ScreenItem[]>;
  /** What becomes of a plan that a task of the plugin proposed. */
  onPlan(listener: (planId: string, state: PlanState) => Handled): void;
  /** The user dropped files of a panel onto the screen. */
  onFilesDropped(listener: (files: readonly ScreenItem[]) => Handled): void;
  /** Runs something once after a while, not after the screen was closed. What it answers takes it back. */
  after(ms: number, run: () => Handled): () => void;
  /** Draws again after something fdash does not see: a promise of your own, a `setTimeout`. */
  redraw(): void;
  onClose(listener: () => void): void;
  /** Closes the tab. */
  close(): Promise<void>;
  readonly log: pluginRuntime.PluginHostImports["log"];
}

/** Says what the screen shows now. It only reads: it runs again after everything that happened. */
export type View = () => Parts;

/** A screen of a plugin, for `definePlugin({ screens: { "<id>": ... } })`. */
export interface ScreenDefinition {
  readonly open: (context: ScreenContext) => View | Promise<View>;
}

/**
 * A screen that fdash draws. `open` runs once for each opened one: its variables are the state, and it answers the view.
 * Until it has, fdash says that the screen loads.
 *
 * ```ts
 * export const greeting = screen(async ({ kv }) => {
 *   let name = await kv.get("name", "");
 *   return () => [
 *     ui.textField("Your name", name, (typed) => { name = typed; }),
 *     ui.button("Save", () => kv.set("name", name), { style: "primary" }),
 *   ];
 * });
 * ```
 */
export const screen = (open: ScreenDefinition["open"]): ScreenDefinition => ({ open });
