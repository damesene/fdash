import type { ErrorBody, ScreenCall, ScreenFile, ScreenOpening, VfsPathDto } from "@fdash-app/contracts";
import type { FoundJob, FrameTask } from "../plugins/frame-calls.ts";
import type { ClientResult } from "../ports/core-client.ts";
import type { ScreenNews } from "./notices.ts";

type Refusal = ErrorBody | null;

/** What fdash does for a screen: the shell with its tabs, dialogs and jobs. A refusal says why something was not done. */
export interface ScreenHost {
  /** What the screen is opened with now: a tab that saved a state gives that. */
  opening(): ScreenOpening;
  /** `null` forgets what was saved. */
  saveState(state: unknown): Refusal;
  startTask(task: FrameTask): Promise<ClientResult<{ readonly id: string }>>;
  cancelTask(jobId: string): Promise<ClientResult<unknown>>;
  findJob(jobId: string): Promise<FoundJob>;
  openSettings(property: string | undefined): Refusal;
  showFile(path: VfsPathDto, isOpened: boolean): Refusal;
  chooseFiles(title: string | undefined): Promise<readonly ScreenFile[] | ErrorBody>;
  close(): void;
  /** Tells the user something of a screen whose tab is closed. */
  tell(news: ScreenNews): void;
}

const ASK_AGAIN_MS = 2_000;

/** What a call of the plugin led to. */
export type CallAnswer =
  | { readonly result: unknown /** The screen waits to hear of this job. */; readonly job?: string }
  | { readonly error: ErrorBody };

const DONE: CallAnswer = { result: null };
const refusedOr = (error: Refusal): CallAnswer => (error === null ? DONE : { error });

const errorOf = (failed: Extract<ClientResult<unknown>, { ok: false }>["error"]): ErrorBody =>
  failed.kind === "api"
    ? { code: failed.code, message: failed.message }
    : { code: failed.kind === "protocol" ? "PROTOCOL_ERROR" : "IO_ERROR", message: failed.message };

/** Does what a plugin asked for its screen. */
export async function answerTo(
  call: ScreenCall,
  host: ScreenHost,
  wait: (ms: number) => Promise<void>,
): Promise<CallAnswer> {
  switch (call.name) {
    case "startTask": {
      const { taskId, title } = call;
      const input = call.input as FrameTask["input"];
      const started = await host.startTask({ taskId, input, ...(title === undefined ? {} : { title }) });
      if (!started.ok) return { error: errorOf(started.error) };
      const { id } = started.value;
      return { result: { jobId: id }, job: id };
    }
    case "cancelTask": {
      const found = await host.findJob(call.jobId);
      if (found === "unknown") return { error: { code: "IO_ERROR", message: "The server was not reached" } };
      // As for a page: the job of a plan is the user's, and other jobs are none of the plugin's business.
      if (found === "gone" || found.kind !== "task")
        return { error: { code: "NOT_FOUND", message: "This plugin has no such task" } };
      const asked = await host.cancelTask(call.jobId);
      return asked.ok ? DONE : { error: errorOf(asked.error) };
    }
    case "followTask":
      return followed(call.jobId, host, wait);
    case "saveState":
      return refusedOr(host.saveState(call.state));
    case "openSettings":
      return refusedOr(host.openSettings(call.property));
    case "showFile":
      return refusedOr(host.showFile(call.path, call.open === true));
    case "chooseFiles": {
      const files = await host.chooseFiles(call.title);
      return "code" in files ? { error: files } : { result: { files } };
    }
    case "close":
      host.close();
      return DONE;
  }
}

async function followed(
  job: string,
  host: ScreenHost,
  wait: (ms: number) => Promise<void>,
): Promise<CallAnswer> {
  let found = await host.findJob(job);
  while (found === "unknown") {
    // The core was not reached, which says nothing of the job.
    await wait(ASK_AGAIN_MS);
    found = await host.findJob(job);
  }
  if (found === "gone")
    return { error: { code: "NOT_FOUND", message: "fdash does not know this job any more" } };
  return { result: found, job };
}
