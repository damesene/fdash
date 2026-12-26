import { checkJson, type JsonValue, type ScreenFile, type ScreenUpdate } from "@fdash-app/contracts";
import { fileKey, pagePath, taskPath } from "../task-path.ts";
import type { Handled } from "./part.ts";
import { isAlike, type SavedState } from "./saved-state.ts";
import type { PlanState, ScreenContext, ScreenItem, ScreenKv } from "./screen.ts";
import type { ScreenTasks } from "./screen-tasks.ts";
import type { Timer } from "./timers.ts";
import type { UiCalls } from "./ui-calls.ts";
import { defined, flag } from "./wire.ts";

/** What a session needs of the process it runs in. */
export interface ScreenHost {
  readonly kv: {
    get(key: string): Promise<JsonValue | undefined>;
    set(key: string, value: JsonValue): Promise<void>;
    delete(key: string): Promise<void>;
    list(prefix?: string): Promise<string[]>;
  };
  readonly settings: ScreenContext["settings"];
  readonly log: ScreenContext["log"];
  readonly timer: Timer;
  update(update: ScreenUpdate): void;
  now(): number;
}

interface Session {
  readonly files: readonly ScreenItem[] | undefined;
  readonly host: ScreenHost;
  readonly saved: SavedState;
  readonly tasks: ScreenTasks;
  readonly calls: UiCalls;
  readonly locale: () => string;
  readonly redraw: () => void;
  readonly after: ScreenContext["after"];
  readonly onClose: (listener: () => void) => unknown;
  readonly onPlan: (listener: (planId: string, state: PlanState) => Handled) => unknown;
  readonly onSettingsChanged: (listener: () => Handled) => unknown;
  readonly onFilesDropped: (listener: (files: readonly ScreenItem[]) => Handled) => unknown;
}

/** A value of the author as JSON; an error says where it is none. */
function jsonOf(value: unknown, name: string): JsonValue {
  const checked = checkJson(withoutUndefined(value), { maxBytes: 1024 * 1024, name });
  if (!checked.ok) throw new Error(checked.problem);
  return checked.value;
}

/** Properties that are `undefined` are not there, as `JSON.stringify` has it: a value may be optional. */
function withoutUndefined(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutUndefined);
  if (typeof value !== "object" || value === null || Object.getPrototypeOf(value) !== Object.prototype)
    return value;
  const there = Object.entries(value).filter(([, one]) => one !== undefined);
  return Object.fromEntries(there.map(([key, one]) => [key, withoutUndefined(one)]));
}

/** What the author's code gets. */
export function screenContext({ host, saved, tasks, calls, ...session }: Session): ScreenContext {
  /** The author's code goes on with the answer and may change something, so the view is drawn after it. */
  const drawnAfter = async <T>(answer: Promise<T>): Promise<T> => {
    try {
      return await answer;
    } finally {
      session.redraw();
    }
  };
  const get = async (key: string, otherwise?: unknown): Promise<unknown> => {
    const value = await drawnAfter(host.kv.get(key));
    return value !== undefined && isAlike(value, otherwise) ? value : otherwise;
  };
  const startTask: ScreenContext["startTask"] = async (taskId, input = null, title) =>
    drawnAfter(tasks.start(taskId, jsonOf(input, `The input of '${taskId}'`), title));
  return {
    files: session.files,
    get locale() {
      return session.locale();
    },
    savedState: (beginning) => saved.begin(beginning),
    kv: {
      // What is stored under the key is the author's own; its kind was compared.
      get: get as ScreenKv["get"],
      set: async (key, value) => drawnAfter(host.kv.set(key, jsonOf(value, `The value of '${key}'`))),
      delete: (key) => drawnAfter(host.kv.delete(key)),
      list: (prefix) => drawnAfter(host.kv.list(prefix)),
    },
    settings: () => drawnAfter(host.settings()),
    startTask,
    runTask: async (taskId, input, title) => drawnAfter((await startTask(taskId, input, title)).done),
    cancelTask: async (jobId) => {
      await drawnAfter(calls.call({ name: "cancelTask", jobId }));
    },
    followTask: (jobId, title = "") => {
      const task = tasks.followAgain(jobId, title);
      void task.done.then(session.redraw, session.redraw);
      return task;
    },
    onJob: (listener) => tasks.listen(listener),
    onFilesDropped: (listener) => void session.onFilesDropped(listener),
    onPlan: (listener) => void session.onPlan(listener),
    onSettingsChanged: (listener) => void session.onSettingsChanged(listener),
    openSettings: async (property) => {
      await calls.call({ name: "openSettings", ...defined({ property }) });
    },
    showFile: async (path, { open } = {}) => {
      await calls.call({ name: "showFile", path: pagePath(path), ...defined({ open: flag(open) }) });
    },
    chooseFiles: async (title) => {
      const chosen = await drawnAfter(calls.call({ name: "chooseFiles", ...defined({ title }) }));
      return (chosen as { readonly files: readonly ScreenFile[] }).files.map(itemOf);
    },
    after: session.after,
    redraw: session.redraw,
    onClose: (listener) => void session.onClose(listener),
    close: async () => {
      await calls.call({ name: "close" });
    },
    log: host.log,
  };
}

/** A file as the plugin's tasks take it. */
export function itemOf({ path, displayName, kind }: ScreenFile): ScreenItem {
  const own = taskPath(path);
  return { key: fileKey(own), path: own, displayName, kind };
}
