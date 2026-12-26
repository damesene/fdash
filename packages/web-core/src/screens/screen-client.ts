import {
  type ErrorBody,
  type FrameJob,
  type ScreenCall,
  type ScreenFile,
  type ScreenMessage,
  ScreenUpdateSchema,
  type WsServerMessage,
} from "@fdash-app/contracts";
import { FrameJobs } from "../plugins/frame-jobs.ts";
import type { CoreClient, CoreSignal } from "../ports/core-client.ts";
import { Outbox, type Schedule } from "./outbox.ts";
import { answerTo, type ScreenHost } from "./screen-host.ts";
import { ScreenSession, type ScreenView } from "./screen-session.ts";

/** Openings in a row that ended with an error before fdash stops and asks the user. */
const MOST_ATTEMPTS = 4;
const AGAIN_MS = 500;
/** A tab that was closed waits so long for the answer to what was typed in it. */
const CLOSING_MS = 10_000;
/** One that lasted so long counts as well opened: what ends it later is a new failure. */
const LASTED_MS = 30_000;

export type ScreenPhase =
  /** Before the first drawing, or on the way back after its process ended: what was drawn stays, but nothing reaches the plugin. */
  | { readonly kind: "opening" }
  | { readonly kind: "open" }
  /** It could not go on. `mayBeginAnew`: it had saved a state, which may be what is wrong. */
  | { readonly kind: "ended"; readonly error: ErrorBody | undefined; readonly mayBeginAnew: boolean };

export interface ScreenSnapshot {
  readonly phase: ScreenPhase;
  /** The last drawing; `undefined` before the first. */
  readonly view: ScreenView | undefined;
}

export interface ScreenClientDeps {
  readonly client: Pick<
    CoreClient,
    "openPluginScreen" | "sendScreenMessages" | "closePluginScreen" | "subscribe"
  >;
  readonly pluginId: string;
  readonly screenId: string;
  readonly host: ScreenHost;
  readonly schedule: Schedule;
  readonly newId: () => string;
}

type Screened = Extract<WsServerMessage, { type: "screen.changed" }>["payload"];

/** One opening of the screen: the session of the core with what belongs to it. */
interface Opening {
  readonly id: string;
  readonly session: ScreenSession;
  readonly outbox: Outbox;
  readonly jobs: FrameJobs;
  /** The calls of the plugin that were taken: after something was lost it sends all again that it has no answer to. */
  readonly calls: Set<number>;
}

/**
 * Keeps a described screen open for its tab: opens it, hands on what happens, and opens it again with what it saved when the
 * plugin or the server was restarted.
 */
export class ScreenClient {
  readonly #deps: ScreenClientDeps;
  readonly #listeners = new Set<() => void>();
  #snapshot: ScreenSnapshot = { phase: { kind: "opening" }, view: undefined };
  #now: Opening | undefined;
  #jobs: readonly FrameJob[] = [];
  #attempts = 0;
  /** The session before this one, as long as what was typed in it has no other. */
  #left: ScreenSession | undefined;
  #isClosed = false;
  /** The last notice that the user could read before the tab was closed. */
  #noticesSeen = 0;
  #unsubscribe: () => void = () => undefined;
  #cancelTimer: () => void = () => undefined;

  constructor(deps: ScreenClientDeps) {
    this.#deps = deps;
  }

  /** What to act on; `undefined` while the plugin hears nothing. */
  get session(): ScreenSession | undefined {
    return this.#snapshot.phase.kind === "open" ? this.#now?.session : undefined;
  }

  readonly snapshot = (): ScreenSnapshot => this.#snapshot;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /**
   * Where fields take what is typed. While the plugin comes back that is the session before: what is typed meanwhile goes into the
   * next one with the rest.
   */
  get typing(): ScreenSession | undefined {
    return this.session ?? (this.#snapshot.phase.kind === "opening" ? this.#left : undefined);
  }

  /** Its tab was closed, and nothing of the user waits any more. */
  get isFinished(): boolean {
    return this.#isClosed && this.#now === undefined;
  }

  /** Something typed cannot be sent yet, so the user should not leave the page. */
  get isAhead(): boolean {
    const { session } = this;
    if (session?.isAhead === true) return true;
    // Before the first drawing the session before still has what was typed.
    const waiting =
      session === undefined ? this.#left : this.#now?.outbox.isStuck === true ? session : undefined;
    return waiting !== undefined && waiting.unstored().length > 0;
  }

  /** The page goes away now. */
  sendLast(): void {
    this.session?.flush();
    this.#now?.outbox.sendLast();
  }

  start(): void {
    this.#unsubscribe = this.#deps.client.subscribe((signal) => this.#hear(signal));
    void this.#open();
  }

  /** Ends the session once the plugin has answered what the user did in it, or will not. */
  close(): void {
    if (this.#isClosed) return;
    this.#isClosed = true;
    this.#noticesSeen = this.session?.view.notices.at(-1)?.n ?? 0;
    if (this.session === undefined) this.#finish();
    else {
      this.#cancelTimer();
      this.#cancelTimer = this.#deps.schedule(CLOSING_MS, () => this.#finish());
      this.#finishIfSettled();
    }
  }

  /** The user wants to try again; `isAnew`: without what the screen saved. */
  retry(isAnew: boolean): void {
    if (isAnew) this.#deps.host.saveState(null);
    this.#attempts = 0;
    void this.#open();
  }

  /** The user interface broke while it drew the screen. */
  notDrawn(problem: string): void {
    this.#ended({ code: "PLUGIN_ERROR", message: `fdash could not draw this screen: ${problem}` });
  }

  /** The jobs of the plugin, whenever a list of them came. */
  jobsChanged(jobs: readonly FrameJob[]): void {
    this.#jobs = jobs;
    this.#now?.jobs.changed(jobs);
  }

  filesDropped(files: readonly ScreenFile[]): void {
    this.#now?.outbox.add({ type: "files", files: [...files] });
  }

  localeChanged(locale: string): void {
    this.#now?.outbox.add({ type: "locale", locale });
  }

  planChanged(planId: string, state: Extract<ScreenMessage, { type: "plan" }>["state"]): void {
    this.#now?.outbox.add({ type: "plan", planId, state });
  }

  #finishIfSettled(): void {
    const opening = this.#now;
    if (this.#isClosed && opening?.session.isSettled === true && opening.outbox.isEmpty) this.#finish();
  }

  /** Nobody sees the screen any more: what was not stored is told by fdash. */
  #finish(): void {
    this.#unsubscribe();
    const { session } = this.#now ?? {};
    this.#leave();
    const left = this.#left?.unstored() ?? [];
    this.#left = undefined;
    const { host } = this.#deps;
    for (const notice of session?.view.notices ?? []) if (notice.n > this.#noticesSeen) host.tell(notice);
    for (const { label, draft, isWaiting } of left)
      if (isWaiting && draft.problem === undefined)
        host.tell({ kind: "notStored", label, text: String(draft.value) });
  }

  async #open(): Promise<void> {
    this.#leave();
    if (this.#isClosed) return;
    const { client, pluginId, screenId, host, newId } = this.#deps;
    const opening = this.#opening(newId());
    this.#now = opening;
    this.#tell({ ...this.#snapshot, phase: { kind: "opening" } });
    const params = { id: pluginId, screenId };
    const opened = await client.openPluginScreen({
      params,
      body: { session: opening.id, opening: host.opening() },
    });
    if (this.#now !== opening) return;
    if (opened.ok) {
      opening.outbox.open();
      opening.jobs.start();
    } else if (opened.error.kind === "network") this.#again(undefined);
    else {
      const { message } = opened.error;
      this.#ended(
        opened.error.kind === "api" ? { ...opened.error, message } : { code: "PROTOCOL_ERROR", message },
      );
    }
  }

  #opening(id: string): Opening {
    const { client, pluginId, screenId, host, schedule } = this.#deps;
    const params = { id: pluginId, screenId };
    const outbox = new Outbox(
      (messages, outlivesPage = false) =>
        client.sendScreenMessages(
          { params, body: { session: id, messages: [...messages] } },
          { outlivesPage },
        ),
      schedule,
      () => this.#again(undefined),
      (refused) => session.refused(refused),
      () => this.#finishIfSettled(),
    );
    const session: ScreenSession = new ScreenSession(
      (message) => outbox.add(message),
      () => this.#drawn(session),
    );
    const jobs = new FrameJobs(
      (job) => outbox.add({ type: "job", job }),
      (jobId) => host.findJob(jobId),
    );
    jobs.changed(this.#jobs);
    return { id, session, outbox, jobs, calls: new Set() };
  }

  /** Ends the running session here and in the core. */
  #leave(): void {
    this.#cancelTimer();
    const opening = this.#now;
    this.#now = undefined;
    if (opening === undefined) return;
    // One that was never drawn has nothing of the user, and what was left before it still waits.
    if (opening.session.view.screen.version > 0) this.#left = opening.session;
    opening.outbox.close();
    opening.jobs.close();
    const { client, pluginId, screenId } = this.#deps;
    const params = { id: pluginId, screenId };
    void client.closePluginScreen({ params, query: { session: opening.id } });
  }

  #hear(signal: CoreSignal): void {
    if (signal.type === "resync") this.#now?.session.repeat();
    if (signal.type !== "event") return;
    const { message } = signal;
    if (message.type === "plugin.settings.changed" && message.payload.pluginId === this.#deps.pluginId)
      this.#now?.outbox.add({ type: "settings" });
    if (message.type !== "screen.changed") return;
    const { payload } = message;
    if (payload.session === this.#now?.id) this.#changed(payload, this.#now);
  }

  #changed({ update, ended }: Screened, opening: Opening): void {
    // The answer to the opening may come later than this, and the user types already.
    opening.outbox.open();
    if (update !== undefined) {
      const read = ScreenUpdateSchema.safeParse(update);
      if (!read.success) {
        const problem = read.error.issues[0];
        this.#isWrong(`${problem?.path.join(".")}: ${problem?.message}`);
        return;
      }
      if (this.#left !== undefined) opening.session.goOnFrom(this.#left);
      const taken = opening.session.update(read.data);
      if (!taken.ok) {
        this.#isWrong(taken.problem);
        return;
      }
      this.#left = undefined;
      for (const call of taken.calls) {
        if (opening.calls.has(call.id)) continue;
        opening.calls.add(call.id);
        void this.#answer(call, opening);
      }
    }
    if (ended === undefined || this.#now !== opening) return;
    // The core closed it without an error: nobody was heard of for long, as the computer slept.
    if (ended.error === undefined) this.#again(undefined);
    else this.#failed(ended.error);
  }

  #isWrong(problem: string): void {
    this.#ended({ code: "PLUGIN_ERROR", message: `The plugin describes its screen wrongly: ${problem}` });
  }

  async #answer(call: ScreenCall, opening: Opening): Promise<void> {
    const wait = (ms: number) => new Promise<void>((resolve) => void this.#deps.schedule(ms, resolve));
    const answer = await answerTo(call, this.#deps.host, wait);
    if (this.#now !== opening) return;
    if ("error" in answer) {
      opening.outbox.add({ type: "answer", call: call.id, error: answer.error });
      return;
    }
    opening.outbox.add({ type: "answer", call: call.id, result: answer.result });
    if (answer.job !== undefined) opening.jobs.known(answer.job);
  }

  #drawn(session: ScreenSession): void {
    const { view } = session;
    if (session === this.#left && this.#snapshot.phase.kind === "opening")
      this.#tell({ ...this.#snapshot, view });
    if (this.#now?.session !== session || view.screen.version === 0) return;
    if (this.#snapshot.phase.kind !== "open")
      this.#cancelTimer = this.#deps.schedule(LASTED_MS, () => {
        this.#attempts = 0;
      });
    this.#tell({ phase: { kind: "open" }, view });
    this.#finishIfSettled();
  }

  #failed(error: ErrorBody): void {
    const retryAfter = error.details?.retryAfterMs;
    const isDrawn = this.#snapshot.phase.kind === "open";
    // What the plugin did wrong may come again with the same press, so the user has to know of it.
    if (isDrawn && error.details?.tooMany !== undefined)
      this.#now?.session.tell({ kind: "openedAgain", reason: error.message });
    // The process of the plugin ended under a screen that worked, or rests after that.
    if (isDrawn || typeof retryAfter === "number")
      this.#again(error, typeof retryAfter === "number" ? retryAfter : AGAIN_MS);
    else this.#ended(error);
  }

  #again(error: ErrorBody | undefined, ms = AGAIN_MS): void {
    if (this.#isClosed) {
      this.#finish();
      return;
    }
    this.#attempts += 1;
    if (this.#attempts > MOST_ATTEMPTS && error !== undefined) {
      this.#ended(error);
      return;
    }
    this.#leave();
    this.#tell({ ...this.#snapshot, phase: { kind: "opening" } });
    this.#cancelTimer = this.#deps.schedule(
      ms * Math.max(1, Math.min(this.#attempts, 8)),
      () => void this.#open(),
    );
  }

  #ended(error: ErrorBody | undefined): void {
    if (this.#isClosed) {
      this.#finish();
      return;
    }
    this.#leave();
    const mayBeginAnew = this.#deps.host.opening().state !== undefined;
    this.#tell({ ...this.#snapshot, phase: { kind: "ended", error, mayBeginAnew } });
  }

  #tell(snapshot: ScreenSnapshot): void {
    this.#snapshot = snapshot;
    for (const listener of this.#listeners) listener();
  }
}
