import {
  checkPageData,
  checkTaskInput,
  checkViewState,
  type ErrorBody,
  type FormValuesDto,
  FRAME_RPC,
  type FrameRpcMethod,
  formatPathText,
  type HostToFrame,
  preloadedRenditionFits,
  type VfsPathDto,
} from "@fdash-app/contracts";
import { fittedRendition } from "./fitted-rendition.ts";
import type { FrameCallResult } from "./frame-calls.ts";
import type { FrameHostDeps } from "./frame-host-deps.ts";
import type { FrameJobs } from "./frame-jobs.ts";
import { Prefetched } from "./frame-prefetch.ts";

type Init = Extract<HostToFrame, { type: "init" }>;

const FILE_METHODS: ReadonlySet<FrameRpcMethod> = new Set([
  "listDirectory",
  "stat",
  "file.url",
  "text.url",
  "rendition.url",
]);
const TASK_METHODS: ReadonlySet<FrameRpcMethod> = new Set(["task.start", "task.cancel"]);

/**
 * What fdash answers a plugin page's calls: each call's params and result are validated against its
 * `FRAME_RPC` entry. File calls need the plugin's `permissions.fs` and answer viewers only: a page in a tab of
 * its own hands its files to a task of its plugin. `invokeCommand` reaches only the plugin's own commands, and
 * `viewer.showing` is taken only from a viewer and only for a file of the folder it was opened in (OQ-12).
 */
export class FrameAnswers {
  readonly #deps: FrameHostDeps;
  readonly #jobs: FrameJobs;
  /** The viewer's content URL, asked for while the frame loads; used once (m6-plan item 17). */
  readonly #content: Prefetched | undefined;
  /** The viewer's rendition, asked for while the frame loads; used once (ADR-0034, viewer use). */
  readonly #rendition: Prefetched | undefined;
  /** The plugin's settings, read while the frame loads; used once. */
  #settings: Promise<FrameCallResult> | undefined;

  /**
   * A viewer whose plugin reads files asks for the shown file's content URL at once, while the
   * frame loads, and its rendition at the frame's size when the plugin uses `frame.renditions`:
   * `init` carries them when they are there by `ready`, else they answer the page's first call
   * for that file. Either way the page fetches without waiting for a round trip of its own
   * (m6-plan item 17) and shows the placeholder at once.
   */
  constructor(deps: FrameHostDeps, jobs: FrameJobs) {
    this.#deps = deps;
    this.#jobs = jobs;
    const { start, readsFiles, calls, renditionFrame } = deps;
    const file = readsFiles && start.slot === "viewer" ? start.file : undefined;
    this.#content = file === undefined ? undefined : new Prefetched(file.path, calls.fileUrl(file.path));
    this.#rendition =
      file === undefined || renditionFrame === undefined
        ? undefined
        : new Prefetched(file.path, fittedRendition(calls, file.path, renditionFrame, start.device));
    this.#settings = deps.usesSettings === true ? calls.settings() : undefined;
  }

  /** The answers asked for while the frame loaded that came in time, for `init`; used up here. */
  ready(): Pick<Init, "fileUrl" | "rendition"> {
    const fileUrl = FRAME_RPC["file.url"].result.safeParse(this.#content?.takeSettled());
    const rendition = FRAME_RPC["rendition.url"].result.safeParse(this.#rendition?.takeSettled());
    return {
      ...(fileUrl.success ? { fileUrl: fileUrl.data } : {}),
      ...(rendition.success ? { rendition: rendition.data } : {}),
    };
  }

  /** The settings may have changed before the page asked: its first call gets these, or asks the app again. */
  settingsChanged(settings: FormValuesDto | undefined): void {
    this.#settings = settings === undefined ? undefined : Promise.resolve({ ok: true, value: settings });
  }

  /** Answers a call, whatever happens. */
  async answer(method: FrameRpcMethod, params: unknown): Promise<FrameCallResult> {
    try {
      return checkedAnswer(method, await this.#answer(method, params));
    } catch {
      return failure("IO_ERROR", `${method} failed`);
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

  async #answer(method: FrameRpcMethod, raw: unknown): Promise<FrameCallResult> {
    const parsed = FRAME_RPC[method].params.safeParse(raw);
    if (!parsed.success) return failure("VALIDATION_ERROR", `Invalid params of ${method}`);
    const { slot } = this.#deps.start;
    if (FILE_METHODS.has(method) && slot === "tab") {
      return failure("UNSUPPORTED", "A page in a tab of its own cannot read files: hand them to a task");
    }
    if (FILE_METHODS.has(method) && !this.#deps.readsFiles) {
      return failure("PERMISSION_DENIED", "This plugin may not read files");
    }
    if (TASK_METHODS.has(method) && this.#deps.runsTasks !== true) {
      return failure("PERMISSION_DENIED", "This plugin does not list frame.tasks in its manifest");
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
      case "text.url":
        return calls.textUrl(params.path as VfsPathDto);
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
      case "settings.set":
        // What was read while the page loaded is old now.
        this.#settings = undefined;
        return calls.saveSettings(params.values as FormValuesDto);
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
      case "task.start": {
        const input = checkTaskInput(params.input);
        if (!input.ok) return failure("VALIDATION_ERROR", input.problem);
        const title = params.title as string | undefined;
        return calls.startTask({
          taskId: params.taskId as string,
          input: input.value,
          ...(title === undefined ? {} : { title }),
        });
      }
      case "task.cancel": {
        const jobId = params.jobId as string;
        return this.#jobs.hasTask(jobId)
          ? calls.cancelTask(jobId)
          : failure("NOT_FOUND", "This plugin has no such task");
      }
      case "kv.get":
        return calls.data.get(params.key as string);
      case "kv.set": {
        const value = checkPageData(params.value);
        return value.ok
          ? calls.data.set(params.key as string, value.value)
          : failure("VALIDATION_ERROR", value.problem);
      }
      case "kv.delete":
        return calls.data.delete(params.key as string);
      case "kv.list":
        return calls.data.list(params.prefix as string | undefined);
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
