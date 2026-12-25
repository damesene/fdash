import {
  type ErrorBody,
  formatPathText,
  type JobDto,
  type VfsPathDto,
  type ViewState,
} from "@fdash-app/contracts";
import {
  type ClientResult,
  type CoreClient,
  type CoreClientError,
  type FrameCallResult,
  type FrameCalls,
  type FrameTask,
  frameJob,
  frameRendition,
  pageSettings,
} from "@fdash-app/web-core";

/**
 * Runs a plugin command on a file or on nothing, like the file menu does (the shell adds what it knows). As
 * `openFolder`, it answers why it could not, `null` when it did.
 */
type RunOnFile = (pluginId: string, commandId: string, file: VfsPathDto | undefined) => ErrorBody | null;

/** What a page asks of the shell around it; it needs folders, dialogs and jobs. */
export interface FrameShellCalls {
  readonly runOnFile: RunOnFile;
  readonly openFolder: (path: VfsPathDto) => ErrorBody | null;
  readonly startTask: (task: FrameTask) => Promise<ClientResult<JobDto>>;
}

export interface FrameCallDeps {
  readonly client: CoreClient;
  readonly pluginId: string;
  /** The file the page shows now, if it shows one: a command the page runs gets it as its selection. */
  readonly file: () => VfsPathDto | undefined;
  /** In a window of its own there is no shell: the calls are refused with this message for the user. */
  readonly shell: FrameShellCalls | { readonly refusal: string };
  readonly showMessage: (level: "info" | "warning" | "error", text: string) => void;
  /** A viewer shows another file of its folder now (checked by `FrameHost`, OQ-12). */
  readonly showing: (path: VfsPathDto) => void;
  /** Keeps where the user is in `path`, the file the viewer shows; `undefined`: in a page with its own tab. */
  readonly saveState: (path: VfsPathDto | undefined, state: ViewState) => void;
}

/** What a call without an answer of its own answers. */
const DONE: FrameCallResult = { ok: true, value: null };

/** A failure as the frame protocol says it: the core's code, or `IO_ERROR` when it was not reached. */
function errorBody(error: CoreClientError): ErrorBody {
  return error.kind === "api"
    ? { code: error.code, message: error.message }
    : { code: error.kind === "protocol" ? "PROTOCOL_ERROR" : "IO_ERROR", message: error.message };
}

function answer<T>(result: ClientResult<T>): FrameCallResult {
  return result.ok ? { ok: true, value: result.value } : { ok: false, error: errorBody(result.error) };
}

/** The answer of a call that only says whether it was done. */
const done = (result: ClientResult<unknown>): FrameCallResult => (result.ok ? DONE : answer(result));

/**
 * What a plugin page's calls do (brief 8.7), on behalf of the user and always through the core:
 * the core checks access and the plugin's permission again (`file.url`). A command runs like one
 * from a menu, on the shown file, and its outcome (a plan, a job) shows the same way.
 */
export function frameCalls(deps: FrameCallDeps): FrameCalls {
  const { client, pluginId, shell } = deps;
  const inShell = async (
    act: (shell: FrameShellCalls) => Promise<FrameCallResult>,
  ): Promise<FrameCallResult> => {
    if ("refusal" in shell) return { ok: false, error: { code: "UNSUPPORTED", message: shell.refusal } };
    return act(shell);
  };
  /** What the shell does at once, or why it did not. */
  const atOnce = (act: (shell: FrameShellCalls) => ErrorBody | null) =>
    inShell(async (shown) => {
      const refused = act(shown);
      return refused === null ? DONE : { ok: false, error: refused };
    });
  return {
    listDirectory: async (path, cursor) =>
      answer(
        await client.listDirectory({
          query: { path: formatPathText(path), ...(cursor === undefined ? {} : { cursor }) },
        }),
      ),
    stat: async (path) => answer(await client.stat({ query: { path: formatPathText(path) } })),
    fileUrl: async (path) => answer(await client.pluginFileUrl(pluginId, formatPathText(path))),
    invokeCommand: async (commandId) =>
      atOnce(({ runOnFile }) => runOnFile(pluginId, commandId, deps.file())),
    openPath: async (path) => atOnce(({ openFolder }) => openFolder(path)),
    showMessage: async (level, text) => {
      deps.showMessage(level, text);
      return DONE;
    },
    showing: async (path) => {
      deps.showing(path);
      return DONE;
    },
    saveState: async (path, state) => {
      deps.saveState(path, state);
      return DONE;
    },
    // The preview of a task's plan and its job are the shell's, so is the start.
    startTask: (task) =>
      inShell(async ({ startTask }) => {
        const started = await startTask(task);
        return started.ok ? { ok: true, value: { jobId: started.value.id } } : answer(started);
      }),
    cancelTask: (jobId) =>
      inShell(async () => {
        return done(await client.cancelJob({ params: { id: jobId } }));
      }),
    findJob: async (jobId) => {
      const found = await client.getJob({ params: { id: jobId } });
      if (found.ok) return frameJob(found.value, pluginId) ?? "unknown";
      return found.error.kind === "api" && found.error.code === "NOT_FOUND" ? "gone" : "unknown";
    },
    data: {
      get: async (key) => answer(await client.getPluginData({ params: { id: pluginId }, query: { key } })),
      set: async (key, value) =>
        done(await client.setPluginData({ params: { id: pluginId }, body: { key, value } })),
      delete: async (key) =>
        done(await client.deletePluginData({ params: { id: pluginId }, query: { key } })),
      list: async (prefix) =>
        answer(
          await client.listPluginData({
            params: { id: pluginId },
            query: prefix === undefined ? {} : { prefix },
          }),
        ),
    },
    // The rendition's state, placeholder and source size from the batch hints route (ADR-0034); the
    // core checks the read access and signs the URL for the user.
    // The plugins page's values: secrets never leave the core, so a page cannot get one.
    settings: async () => {
      const read = await client.getPluginSettings({ params: { id: pluginId } });
      return read.ok ? { ok: true, value: pageSettings(read.value) } : answer(read);
    },
    rendition: async (path, edge, facts) => {
      const item = { path, rendition: true, ...(facts === true ? { facts } : {}) };
      const hints = await client.fileHints({ body: { items: [item], edge } });
      if (!hints.ok) return answer(hints);
      return { ok: true, value: frameRendition(hints.value.items[0], (token) => client.renditionUrl(token)) };
    },
  };
}
