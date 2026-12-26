import type { ScreenMessage, ScreenOpening, ScreenUpdate, ScreenUserMessage } from "@fdash-app/contracts";
import { AuthorAdvice } from "./author-advice.ts";
import { changesOf } from "./changes.ts";
import { Closing } from "./closing.ts";
import { Description, type Known, type TopBanner } from "./description.ts";
import { ElementAges } from "./element-ages.ts";
import { HandlerRuns, messageOf } from "./handler-runs.ts";
import { KeyNames } from "./key-names.ts";
import { IS_INPUT, notDrawn, placeOf, typedIn } from "./message-places.ts";
import type { AtCell, Handled } from "./part.ts";
import { SavedState } from "./saved-state.ts";
import type { PlanState, ScreenDefinition, ScreenItem, View } from "./screen.ts";
import { itemOf, type ScreenHost, screenContext } from "./screen-context.ts";
import { ScreenTasks } from "./screen-tasks.ts";
import { TableStates } from "./table-states.ts";
import { Timers } from "./timers.ts";
import { UiCalls } from "./ui-calls.ts";

const SLOW_VIEW_MS = 100;
/** What a plugin tells by itself (progress) is gathered for so long; an answer to the user never waits. */
const GATHER_MS = 30;
const SAVE_AFTER_MS = 300;

/** One opened screen: runs the author's code, draws its view after everything that happened and tells what changed. */
export class ScreenSession {
  /** Rejects when the screen cannot go on: its `open` or its view threw. */
  readonly failed: Promise<never>;
  readonly #host: ScreenHost;
  readonly #timers: Timers;
  readonly #calls = new UiCalls(() => this.#timers.once("call", 0, () => this.#draw()));
  readonly #tasks = new ScreenTasks(this.#calls);
  readonly #runs: HandlerRuns;
  readonly #saved: SavedState;
  readonly #tables = new TableStates();
  readonly #closers: (() => void)[] = [];
  readonly #dropListeners: ((files: readonly ScreenItem[]) => Handled)[] = [];
  readonly #planListeners: ((planId: string, state: PlanState) => Handled)[] = [];
  readonly #settingsListeners: (() => Handled)[] = [];
  readonly #ages = new ElementAges();
  readonly #names = new KeyNames();
  /** Dialogs whose `onClose` is at work. */
  readonly #closing = new Closing();
  readonly #advice = new AuthorAdvice((advice) => this.#host.log.write("warn", advice));
  /** The last view threw, so its state is no good to begin with. */
  #isViewBroken = false;
  #fail: (error: unknown) => void = () => undefined;
  #view: View | undefined;
  /** The newest drawing, and the one the user interface was told. */
  #drawn: Description | undefined;
  #told: Description | undefined;
  #isStale = true;
  /** The user interface lost something and wants all of it. */
  #isAsked = false;
  #version = 0;
  #heard = 0;
  #answered = 0;
  #locale: string;
  /** Why the savedState is not saved, as long as that is so. */
  #stateProblem: string | undefined;
  #isClosed = false;

  constructor(definition: ScreenDefinition, opening: ScreenOpening, host: ScreenHost) {
    this.#host = host;
    this.#locale = opening.locale;
    this.#timers = new Timers(host.timer);
    this.#saved = new SavedState(opening.state);
    this.#runs = new HandlerRuns(
      () => this.redrawSoon(),
      (error) => this.#log("warn", "A handler of the screen failed", error),
    );
    this.failed = new Promise((_, reject) => {
      this.#fail = (error) => {
        this.close();
        reject(error);
      };
    });
    this.failed.catch(() => undefined);
    void this.#open(definition, opening);
  }

  async #open(definition: ScreenDefinition, opening: ScreenOpening): Promise<void> {
    const context = screenContext({
      files: opening.files?.map(itemOf),
      host: this.#host,
      saved: this.#saved,
      tasks: this.#tasks,
      calls: this.#calls,
      locale: () => this.#locale,
      redraw: () => this.redrawSoon(),
      after: (ms, run) =>
        this.#timers.after(ms, () => {
          this.#runs.runAside(run);
          this.#draw();
        }),
      onClose: (listener) => this.#closers.push(listener),
      onFilesDropped: (listener) => this.#dropListeners.push(listener),
      onPlan: (listener) => this.#planListeners.push(listener),
      onSettingsChanged: (listener) => this.#settingsListeners.push(listener),
    });
    try {
      const view = await definition.open(context);
      if (typeof view !== "function") throw new Error("A screen has to answer its view, a function");
      this.#view = view;
      this.#draw();
    } catch (error) {
      this.#log("error", "The screen could not be opened", error);
      this.#fail(error);
    }
  }

  receive(messages: readonly ScreenMessage[]): void {
    if (this.#isClosed) return;
    for (const message of messages) {
      this.#heard = message.n;
      this.#handle(message);
      this.#isStale = true;
    }
    const before = this.#told;
    this.#draw();
    this.#advice.typed(messages, before, this.#told);
  }

  redrawSoon(): void {
    this.#isStale = true;
    this.#timers.once("draw", GATHER_MS, () => this.#draw());
  }

  close(): void {
    if (this.#isClosed) return;
    this.#isClosed = true;
    this.#timers.close();
    for (const closer of this.#closers) closer();
  }

  #handle(message: ScreenMessage): void {
    switch (message.type) {
      case "repeat":
        this.#isAsked = true;
        return;
      case "answer":
        this.#calls.answered(message);
        // Whoever waits for it goes on in a moment, and may change something.
        this.redrawSoon();
        // Such as the number of a task: were it lost, the task would be started again.
        this.#timers.once("answer", 0, () => this.#save());
        return;
      case "job":
        this.#runs.runAside(() => this.#tasks.heard(message.job));
        return;
      case "files":
        for (const listener of this.#dropListeners) this.#runs.run(() => listener(message.files.map(itemOf)));
        return;
      case "plan":
        for (const listener of this.#planListeners)
          this.#runs.runAside(() => listener(message.planId, message.state));
        return;
      case "settings":
        for (const listener of this.#settingsListeners) this.#runs.runAside(listener);
        return;
      case "locale":
        this.#locale = message.locale;
        return;
      case "rows":
        this.#tables.shown(message);
        return;
      case "cursor":
      case "open":
      case "dismiss":
      case "select":
      case "collapse":
      case "sort":
      case "change":
      case "submit":
      case "press":
      case "edit":
      case "paste":
        this.#byUser(message);
    }
  }

  /**
   * Looks at a drawing made after the message before: that one may have enabled the button pressed now, or put another
   * element at its place.
   */
  #byUser(message: ScreenUserMessage): void {
    const drawing = this.#newest();
    if (drawing === undefined) return;
    const told = this.#told;
    if (this.#ages.isAnother(message, told, drawing)) {
      if (!IS_INPUT.has(message.type) || this.#ages.isRepeated(message)) return;
      const place = placeOf(message, drawing);
      if (place !== undefined && this.#runs.isBusy(place)) return;
      // What was typed for another field must not stand in this one.
      const isSame = message.type !== "change" && drawing.isRelabelled(message.id, told);
      this.#runs.refuse(isSame ? place : undefined, typedIn(message));
      this.#advice.relabelled(message.id, told, drawing);
      return;
    }
    if (message.type === "sort") {
      this.#tables.sorted(message);
      return;
    }
    const listener = drawing.listenerOf(message);
    if (listener === undefined) {
      // The user interface sends nothing for what it shows as disabled, so the user saw it otherwise.
      const wasThere = told?.listenerOf(message) !== undefined;
      if (IS_INPUT.has(message.type) && wasThere && !this.#ages.isRepeated(message))
        this.#runs.refuse(placeOf(message, drawing), typedIn(message));
      return;
    }
    if (this.#ages.isRepeated(message) && message.type !== "press") return;
    const { id } = message;
    const atCell: AtCell = (row, column, handler) =>
      this.#runs.runAside(handler, { id, row, inRow: column, isButton: false });
    const handler = () => this.#advice.watched(message.type, listener(atCell), this.#look);
    const isClose = message.type === "dismiss";
    this.#runs.run(isClose ? () => this.#closing.until(id, handler()) : handler, placeOf(message, drawing));
    if (message.type === "press" || message.type === "open") this.#ages.pressed(message, this.#version);
  }

  /** What the user was told last, and how everything is now. */
  readonly #look = () => ({
    told: this.#told,
    heard: this.#heard,
    now: () => {
      this.#isStale = true;
      return this.#newest();
    },
  });

  /** The drawing of how everything is now; `undefined` while the screen opens or when it failed. */
  #newest(): Description | undefined {
    if (this.#view === undefined || this.#isClosed) return undefined;
    if (!this.#isStale) return this.#drawn;
    try {
      const began = this.#host.now();
      this.#drawn = new Description(this.#view(), this.#known());
      this.#isStale = false;
      this.#isViewBroken = false;
      const ms = Math.round(this.#host.now() - began);
      if (ms > SLOW_VIEW_MS) this.#host.log.write("warn", `The view of the screen took ${ms} ms`);
      return this.#drawn;
    } catch (error) {
      this.#isViewBroken = true;
      this.#log("error", "The view of the screen failed", error);
      if (this.#drawn === undefined) {
        this.#fail(error);
        return undefined;
      }
      // The screen before stays, with its variables: what the user does next may put it right.
      this.#drawn = Description.below(notDrawn(error), this.#drawn);
      this.#isStale = false;
      return this.#drawn;
    }
  }

  #draw(): void {
    this.#isStale = true;
    const next = this.#newest();
    if (this.#isClosed) return;
    if (next === undefined) {
      this.#tell({});
      return;
    }
    const known = this.#isAsked ? undefined : this.#told;
    const isWhole = known === undefined;
    const changes = changesOf(known, next);
    this.#isAsked = false;
    this.#told = next;
    this.#forgetGone(next);
    this.#timers.once("save", SAVE_AFTER_MS, () => this.#save());
    this.#tell({ ...(isWhole ? { whole: true } : {}), ...changes });
  }

  #tell(changes: Omit<ScreenUpdate, "version" | "answers" | "calls">): void {
    const calls = this.#calls.take(changes.whole === true);
    const isNews = Object.keys(changes).length > 0 || calls.length > 0 || this.#answered < this.#heard;
    if (!isNews) return;
    this.#version += 1;
    this.#answered = this.#heard;
    if (this.#told !== undefined) this.#ages.told(this.#told, this.#version);
    this.#host.update({
      version: this.#version,
      answers: this.#heard,
      ...changes,
      ...(calls.length === 0 ? {} : { calls }),
    });
  }

  /** What comes back after it was gone is a new one. */
  #forgetGone(drawing: Description): void {
    this.#tables.keepOnly(drawing.elements);
    this.#runs.keepOnly((id) => drawing.identityOf(id));
  }

  #save(): void {
    if (this.#isViewBroken) return;
    let problem: string | undefined;
    try {
      const state = this.#saved.changed();
      if (state !== undefined)
        this.#calls.call({ name: "saveState", state }).catch((error: unknown) => {
          this.#log("warn", "The savedState was not saved", error);
        });
    } catch (error) {
      problem = messageOf(error);
      if (this.#stateProblem === undefined) this.#log("error", "The savedState was not saved", error);
    }
    if (problem === this.#stateProblem) return;
    this.#stateProblem = problem;
    this.#draw();
  }

  #known(): Known {
    const banners: TopBanner[] = [];
    if (this.#stateProblem !== undefined) banners.push({ id: "problem", text: this.#stateProblem });
    const { failure } = this.#runs;
    if (failure !== undefined)
      banners.push({ id: "failure", text: failure, onClose: () => this.#runs.forgetFailure() });
    return {
      banners,
      pressState: (...place) => this.#runs.press(...place),
      refusal: (...place) => this.#runs.refusal(...place),
      window: this.#tables.window,
      sort: this.#tables.sort,
      sorter: this.#tables.sorter,
      isClosing: (id) => this.#closing.has(id),
      nameOf: (keys) => this.#names.nameOf(keys),
    };
  }

  #log(level: "warn" | "error", what: string, error: unknown): void {
    const stack = error instanceof Error && error.stack !== undefined ? `\n${error.stack}` : "";
    this.#host.log.write(level, `${what}: ${messageOf(error)}${stack}`);
  }
}
