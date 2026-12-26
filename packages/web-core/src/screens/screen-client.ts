import type {
  CarriedScreen,
  ErrorBody,
  FrameJob,
  ScreenFile,
  ScreenMessage,
  WsServerMessage,
} from "@fdash-app/contracts";
import type { CoreSignal } from "../ports/core-client.ts";
import { Attempts } from "./attempts.ts";
import { type Left, leftOf } from "./carried.ts";
import { errorBody, LastWords, typedOf } from "./last-words.ts";
import { type Cut, type HandedOver, type HandOver, Leaving } from "./leaving.ts";
import { isOpeningSettled, newOpening, type Opening, stopOpening, takeCalls, takeUpdate } from "./opening.ts";
import type { ScreenClientDeps } from "./screen-client-deps.ts";
import type { ScreenSnapshot } from "./screen-phase.ts";
import { ScreenSession } from "./screen-session.ts";

const AGAIN_MS = 500;
/** A tab that was closed or moves to another window waits so long for the answer to what was done in it. */
export const CLOSING_MS = 10_000;
/**
 * A screen that came from another window is drawn in this time, or opened anew. The plugin had answered everything, so silence means
 * that the core did not hand on the question: the other window went on in the session after all.
 */
const ARRIVING_MS = 10_000;
/** One that lasted so long counts as well opened: what ends it later is a new failure. */
const LASTED_MS = 30_000;

type Screened = Extract<WsServerMessage, { type: "screen.changed" }>["payload"];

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
  readonly #attempts = new Attempts();
  /** The session before this one, as long as what was typed in it has no other. */
  #left: Left | undefined;
  readonly #leaving: Leaving;
  #isClosed = false;
  readonly #lastWords = new LastWords();
  #unsubscribe: () => void = () => undefined;
  #cancelTimer: () => void = () => undefined;

  constructor(deps: ScreenClientDeps) {
    this.#deps = deps;
    this.#leaving = new Leaving(deps.schedule, CLOSING_MS);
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
    const left = this.#left instanceof ScreenSession ? this.#left : undefined;
    return this.session ?? (this.#snapshot.phase.kind === "opening" ? left : undefined);
  }

  /** Its tab was closed, and nothing of the user waits any more. */
  get isFinished(): boolean {
    return this.#isClosed && this.#now === undefined;
  }

  /** Something typed cannot be sent yet, so the user should not leave the page. */
  get isAhead(): boolean {
    // The window that takes it has it all, or this one goes on with it.
    if (this.#leaving.isAway) return false;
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

  /** `carried`: goes on with the session that another window handed over; `left`: with what `endForNext` answered. */
  start(carried?: CarriedScreen, left?: Left): void {
    this.#left = left;
    this.#unsubscribe = this.#deps.client.subscribe((signal) => this.#hear(signal));
    if (carried === undefined) void this.#open();
    else this.#goOnWith(carried);
  }

  /**
   * Lets the plugin answer everything, stops and answers what the other window needs to go on (ADR-0038, amendment of 2026-12-26).
   * `undefined`: the plugin was not reached or still works on something, and nothing has changed.
   */
  handOver(how: HandOver): Promise<HandedOver | undefined> {
    const left = this.#leaving.wait(how, () => this.#goOnIfSettled());
    this.#goOnIfSettled();
    return left;
  }

  /** It was handed over, but the other window did not take it. */
  stay(): void {
    this.#leaving.take()?.goBack();
  }

  /** The other window has the screen: this one forgets it. */
  release(): void {
    this.#isClosed = true;
    this.#leaving.take();
    this.#leave();
    this.#unsubscribe();
  }

  /** Another version of the plugin is there: ends the session and answers what the next one has to go on with. */
  endForNext(): Left | undefined {
    const carried = this.#takeBack();
    this.release();
    return carried === undefined ? this.#left : leftOf(carried);
  }

  /** Ends the session once the plugin has answered what the user did in it, or will not. `isGone`: the tab stays without it. */
  close(isGone = false): void {
    if (this.#isClosed) return;
    this.#isClosed = true;
    this.#takeBack();
    this.#lastWords.closing(isGone, this.session?.view);
    if (this.session === undefined) this.#finish();
    else {
      this.#cancelTimer();
      this.#cancelTimer = this.#deps.schedule(CLOSING_MS, () => this.#finish());
      this.#goOnIfSettled();
    }
  }

  /** The user wants to try again; `isAnew`: without what the screen saved. */
  retry(isAnew: boolean): void {
    if (isAnew) this.#deps.host.saveState(null);
    this.#attempts.reset();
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

  /** What waited for the plugin to answer everything. */
  #goOnIfSettled(): void {
    if (!this.#isClosed)
      this.#leaving.goIfSettled(
        () => this.#isSettled,
        () => this.#cut(),
      );
    else if (this.#isSettled) this.#finish();
  }

  get #isSettled(): boolean {
    if (this.#snapshot.phase.kind === "ended") return true;
    return this.session !== undefined && this.#now !== undefined && isOpeningSettled(this.#now);
  }

  /** Ends the session in this window only. One that ended before goes with what it left. */
  #cut(): Cut {
    const { phase } = this.#snapshot;
    const opening = this.#stop();
    this.#tell({ ...this.#snapshot, phase: { kind: "moving" } });
    if (opening === undefined)
      return { handed: typedOf(this.#left), goBack: () => this.#tell({ ...this.#snapshot, phase }) };
    this.#unsubscribe();
    const screen = opening.session.carried(opening.id, opening.outbox.said);
    return { handed: { screen }, goBack: () => this.start(screen) };
  }

  /** It does not go to another window any more, and ends here. */
  #takeBack(): CarriedScreen | undefined {
    this.#leaving.giveUp();
    const screen = this.#leaving.take()?.handed.screen;
    if (screen !== undefined) this.#closeInCore(screen.session);
    return screen;
  }

  /** The session that another window handed over. */
  #goOnWith(carried: CarriedScreen): void {
    this.#left = leftOf(carried);
    const opening = this.#opening(carried);
    this.#now = opening;
    this.#tell({ ...this.#snapshot, phase: { kind: "moving" } });
    opening.outbox.open();
    opening.session.repeat();
    opening.jobs.start();
    this.#waitForDrawing(opening);
  }

  #waitForDrawing(opening: Opening): void {
    this.#cancelTimer = this.#deps.schedule(ARRIVING_MS, () => {
      // The core is not reached: once it is, the plugin is asked.
      if (!opening.outbox.isEmpty) this.#waitForDrawing(opening);
      else this.#again(undefined);
    });
  }

  /** Nobody sees the screen any more: what was not stored is told by fdash. */
  #finish(): void {
    this.#unsubscribe();
    const view = this.#now?.session.view;
    this.#leave();
    for (const news of this.#lastWords.of(view, this.#left)) this.#deps.host.tell(news);
    this.#left = undefined;
  }

  async #open(): Promise<void> {
    this.#leave();
    if (this.#isClosed) return;
    const { client, pluginId, screenId, host, newId } = this.#deps;
    const opening = this.#opening({ session: newId() });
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
    else this.#ended(errorBody(opened.error));
  }

  #opening(from: CarriedScreen | { readonly session: string }): Opening {
    return newOpening({
      ...this.#deps,
      from,
      knownJobs: this.#jobs,
      onLost: () => this.#again(undefined),
      onSent: () => this.#goOnIfSettled(),
      onChange: (session) => this.#drawn(session),
    });
  }

  /** Ends the running session here and in the core. */
  #leave(): void {
    const opening = this.#stop();
    if (opening === undefined) return;
    // One that was never drawn has nothing of the user, and what was left before it still waits.
    if (opening.session.view.screen.version > 0) this.#left = opening.session;
    this.#closeInCore(opening.id);
  }

  /** Says and hears nothing more in the running session. */
  #stop(): Opening | undefined {
    this.#cancelTimer();
    const opening = this.#now;
    this.#now = undefined;
    if (opening !== undefined) stopOpening(opening);
    return opening;
  }

  #closeInCore(session: string): void {
    const { client, pluginId, screenId } = this.#deps;
    void client.closePluginScreen({ params: { id: pluginId, screenId }, query: { session } });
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
      const taken = takeUpdate(opening, update, this.#left);
      if (!taken.ok) {
        const message = `The plugin describes its screen wrongly: ${taken.problem}`;
        this.#ended({ code: "PLUGIN_ERROR", message });
        return;
      }
      // Something from before a hand-over is no drawing yet.
      if (opening.session.view.screen.version > 0) this.#left = undefined;
      takeCalls(opening, taken.calls, this.#deps.host, this.#deps.schedule);
    }
    if (ended === undefined || this.#now !== opening) return;
    // The core closed it without an error: nobody was heard of for long, as the computer slept.
    if (ended.error === undefined) this.#again(undefined);
    else this.#failed(ended.error);
  }

  #drawn(session: ScreenSession): void {
    const { view } = session;
    if (session === this.#left && this.#snapshot.phase.kind === "opening")
      this.#tell({ ...this.#snapshot, view });
    if (this.#now?.session !== session || view.screen.version === 0) return;
    if (this.#snapshot.phase.kind !== "open") {
      this.#cancelTimer();
      this.#cancelTimer = this.#deps.schedule(LASTED_MS, () => this.#attempts.reset());
    }
    this.#tell({ phase: { kind: "open" }, view });
    this.#goOnIfSettled();
  }

  #failed(error: ErrorBody): void {
    const retryAfter = error.details?.retryAfterMs;
    const { kind } = this.#snapshot.phase;
    const isDrawn = kind === "open" || kind === "moving";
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
    const waitMs = this.#attempts.next(ms);
    if (this.#attempts.isTooMany && error !== undefined) {
      this.#ended(error);
      return;
    }
    this.#leave();
    this.#tell({ ...this.#snapshot, phase: { kind: "opening" } });
    this.#cancelTimer = this.#deps.schedule(waitMs, () => void this.#open());
  }

  #ended(error: ErrorBody | undefined): void {
    if (this.#isClosed) {
      this.#finish();
      return;
    }
    this.#leave();
    const mayBeginAnew = this.#deps.host.opening().state !== undefined;
    this.#tell({ ...this.#snapshot, phase: { kind: "ended", error, mayBeginAnew } });
    this.#goOnIfSettled();
  }

  #tell(snapshot: ScreenSnapshot): void {
    this.#snapshot = snapshot;
    for (const listener of this.#listeners) listener();
  }
}
