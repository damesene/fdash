import { type CarriedScreen, type FrameJob, type ScreenCall, ScreenUpdateSchema } from "@fdash-app/contracts";
import { FrameJobs } from "../plugins/frame-jobs.ts";
import type { CoreClient } from "../ports/core-client.ts";
import type { Left } from "./carried.ts";
import { Outbox, type Schedule } from "./outbox.ts";
import { answerTo, type ScreenHost } from "./screen-host.ts";
import { ScreenSession, type UpdateResult } from "./screen-session.ts";

/** One opening of a screen: the session of the core with what belongs to it. */
export interface Opening {
  readonly id: string;
  readonly session: ScreenSession;
  readonly outbox: Outbox;
  readonly jobs: FrameJobs;
  /** The calls of the plugin that were taken: after something was lost it sends all again that it has no answer to. */
  readonly calls: Set<number>;
  /** Those of them that fdash still works on. */
  readonly answering: Set<number>;
}

export interface OpeningOptions {
  readonly client: Pick<CoreClient, "sendScreenMessages">;
  readonly pluginId: string;
  readonly screenId: string;
  readonly host: Pick<ScreenHost, "findJob">;
  readonly schedule: Schedule;
  /** The session that another window handed over, or a new one with this id. */
  readonly from: CarriedScreen | { readonly session: string };
  readonly knownJobs: readonly FrameJob[];
  /** The core does not know the session any more. */
  readonly onLost: () => void;
  /** The core has taken some messages. */
  readonly onSent: () => void;
  readonly onChange: (session: ScreenSession) => void;
}

export function newOpening(options: OpeningOptions): Opening {
  const { client, pluginId, screenId, host, schedule, from, knownJobs } = options;
  const { session: id } = from;
  const carried = "said" in from ? from : undefined;
  const outbox = new Outbox(
    (messages, outlivesPage = false) =>
      client.sendScreenMessages(
        { params: { id: pluginId, screenId }, body: { session: id, messages: [...messages] } },
        { outlivesPage },
      ),
    schedule,
    options.onLost,
    (refused) => session.refused(refused),
    options.onSent,
    carried?.said,
  );
  const session: ScreenSession = new ScreenSession(
    (message) => outbox.add(message),
    () => options.onChange(session),
    carried,
  );
  const jobs = new FrameJobs(
    (job) => outbox.add({ type: "job", job }),
    (jobId) => host.findJob(jobId),
  );
  jobs.changed(knownJobs);
  return { id, session, outbox, jobs, calls: new Set(), answering: new Set() };
}

/** Says and hears nothing more in it; the core still has the session. */
export function stopOpening({ outbox, jobs }: Opening): void {
  outbox.close();
  jobs.close();
}

/** Whether the plugin has answered everything, and fdash too: what it still does for the plugin would be done twice. */
export const isOpeningSettled = ({ session, outbox, answering }: Opening): boolean =>
  session.isSettled && outbox.isEmpty && answering.size === 0;

/** Takes an update as the core sent it; `left`: what the session before had, until this one is drawn. */
export function takeUpdate({ session }: Opening, update: unknown, left: Left | undefined): UpdateResult {
  const read = ScreenUpdateSchema.safeParse(update);
  if (!read.success) {
    const problem = read.error.issues[0];
    return { ok: false, problem: `${problem?.path.join(".")}: ${problem?.message}` };
  }
  if (left !== undefined) session.goOnFrom(left);
  return session.update(read.data);
}

/** Does what the plugin asks for, each once. */
export function takeCalls(
  { calls: taken, answering, outbox, jobs }: Opening,
  calls: readonly ScreenCall[],
  host: ScreenHost,
  schedule: Schedule,
): void {
  const wait = (ms: number) => new Promise<void>((resolve) => void schedule(ms, resolve));
  for (const call of calls) {
    if (taken.has(call.id)) continue;
    taken.add(call.id);
    answering.add(call.id);
    void answerTo(call, host, wait).then((answer) => {
      answering.delete(call.id);
      if ("error" in answer) {
        outbox.add({ type: "answer", call: call.id, error: answer.error });
        return;
      }
      outbox.add({ type: "answer", call: call.id, result: answer.result });
      if (answer.job !== undefined) jobs.known(answer.job);
    });
  }
}
