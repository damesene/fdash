import { type ErrorBody, formatPathText, type VfsPathDto, type ViewState } from "@fdash-app/contracts";
import {
  type ClientResult,
  type CoreClient,
  type CoreClientError,
  type FrameCallResult,
  type FrameCalls,
  frameRendition,
} from "@fdash-app/web-core";

/** Runs a plugin command on one file, like the file menu does (the shell adds what it knows). */
export type RunOnFile = (pluginId: string, commandId: string, file: VfsPathDto) => void;

export interface FrameCallDeps {
  readonly client: CoreClient;
  readonly pluginId: string;
  /** The file the page shows now: a command the page runs gets it as its selection. */
  readonly file: () => VfsPathDto;
  readonly runOnFile: RunOnFile;
  readonly openFolder: (path: VfsPathDto) => void;
  readonly showMessage: (level: "info" | "warning" | "error", text: string) => void;
  /** A viewer shows another file of its folder now (checked by `FrameHost`, OQ-12). */
  readonly showing: (path: VfsPathDto) => void;
  /** Keeps where the user is in `path`, the file the viewer shows. */
  readonly saveState: (path: VfsPathDto, state: ViewState) => void;
}

/** A failure as the frame protocol says it: the core's code, or `IO_ERROR` when it was not reached. */
function errorBody(error: CoreClientError): ErrorBody {
  return error.kind === "api"
    ? { code: error.code, message: error.message }
    : { code: error.kind === "protocol" ? "PROTOCOL_ERROR" : "IO_ERROR", message: error.message };
}

function answer<T>(result: ClientResult<T>): FrameCallResult {
  return result.ok ? { ok: true, value: result.value } : { ok: false, error: errorBody(result.error) };
}

/**
 * What a plugin page's calls do (brief 8.7), on behalf of the user and always through the core:
 * the core checks access and the plugin's permission again (`file.url`). A command runs like one
 * from a menu, on the shown file, and its outcome (a plan, a job) shows the same way.
 */
export function frameCalls(deps: FrameCallDeps): FrameCalls {
  const { client, pluginId } = deps;
  return {
    listDirectory: async (path, cursor) =>
      answer(
        await client.listDirectory({
          query: { path: formatPathText(path), ...(cursor === undefined ? {} : { cursor }) },
        }),
      ),
    stat: async (path) => answer(await client.stat({ query: { path: formatPathText(path) } })),
    fileUrl: async (path) => answer(await client.pluginFileUrl(pluginId, formatPathText(path))),
    invokeCommand: async (commandId) => {
      deps.runOnFile(pluginId, commandId, deps.file());
      return { ok: true, value: null };
    },
    openPath: async (path) => {
      deps.openFolder(path);
      return { ok: true, value: null };
    },
    showMessage: async (level, text) => {
      deps.showMessage(level, text);
      return { ok: true, value: null };
    },
    showing: async (path) => {
      deps.showing(path);
      return { ok: true, value: null };
    },
    saveState: async (path, state) => {
      deps.saveState(path, state);
      return { ok: true, value: null };
    },
    // The rendition's state, placeholder and source size from the batch hints route (ADR-0034); the
    // core checks the read access and signs the URL for the user.
    // The plugins page's values: secrets never leave the core, so a page cannot get one.
    settings: async () => {
      const read = await client.getPluginSettings({ params: { id: pluginId } });
      return read.ok ? { ok: true, value: read.value.values } : answer(read);
    },
    rendition: async (path, edge, facts) => {
      const item = { path, rendition: true, ...(facts === true ? { facts } : {}) };
      const hints = await client.fileHints({ body: { items: [item], edge } });
      if (!hints.ok) return answer(hints);
      return { ok: true, value: frameRendition(hints.value.items[0], (token) => client.renditionUrl(token)) };
    },
  };
}
