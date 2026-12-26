import type {
  FrameJob,
  JsonValue,
  ScreenCall,
  ScreenElement,
  ScreenElementOf,
  ScreenRow,
} from "@fdash-app/contracts";
import type { PlanState, ScreenDefinition, ScreenItem } from "../screen/screen.ts";
import type { PluginHarness } from "./harness.ts";
import { screenFile } from "./screen-file.ts";
import { ShownScreen } from "./shown-screen.ts";
import { TaskJobs } from "./task-jobs.ts";
import { type Said, TestSession } from "./test-session.ts";

export interface OpenScreenOptions {
  /** What was marked when the screen was opened; `path` of a harness makes the paths. */
  readonly files?: readonly ScreenItem[];
  /** What the plugin has stored for the user; not with a harness, which has its own. */
  readonly kv?: Readonly<Record<string, JsonValue>>;
  readonly settings?: JsonValue;
  /** The `state` of a screen that was open before: it comes back with it. */
  readonly state?: JsonValue | undefined;
  /** `en` by default. */
  readonly locale?: string;
  /** Tasks the screen starts run in it, each to its end before the action that started it is over, and share the stored data. */
  readonly harness?: PluginHarness;
  /**
   * Answers what the screen asks of fdash (`chooseFiles`, `showFile`, a `startTask` without a harness, ...); what it throws the
   * screen gets as an error. Without it a task gets a number and waits for `job`, and no file is chosen.
   */
  readonly onCall?: (call: ScreenCall) => unknown;
}

/** Which of several: the row by its key, the table by its label. */
interface InTable {
  readonly table?: string | undefined;
}

/**
 * A screen as the user has it, for tests: things are found by the label or key that the user sees or the author gave, and what
 * is not there or disabled is an error that says what is. Every action ends when the screen has answered it.
 */
export interface OpenedScreen {
  /** Every text on the screen from the top down, labels and cells too. */
  readonly texts: readonly string[];
  /** The element of a type with a label, a title or a text; the only one of the type without. */
  element<T extends ScreenElement["type"]>(type: T, label?: string): ScreenElementOf<T>;
  /** The rows of a table, up to 400, headings among them. */
  rows(table?: string): readonly ScreenRow[];
  /** Presses a button; with `row` one of a row. A question before it is answered with yes. */
  press(label: string, options?: InTable & { readonly row?: string | number }): Promise<void>;
  /** Types into a field, ticks a check box, chooses in a select or a filter by the key of the choice. */
  type(label: string, value: string | boolean): Promise<void>;
  /** Enter in a field with `onSubmit`. */
  submit(label: string): Promise<void>;
  edit(row: string | number, column: string, value: string, options?: InTable): Promise<void>;
  /** Enter on a row, or choosing a card by its key. */
  open(row: string | number, options?: InTable): Promise<void>;
  cursor(row: string | number, options?: InTable): Promise<void>;
  /** `to`: with all rows up to that one. */
  select(
    row: string | number,
    selected: boolean,
    options?: InTable & { readonly to?: string | number },
  ): Promise<void>;
  collapse(row: string | number, collapsed: boolean, options?: InTable): Promise<void>;
  /** Closes the open dialog, else goes back from the details. */
  dismiss(): Promise<void>;
  drop(files: readonly ScreenItem[]): Promise<void>;
  /** What became of a plan that a task proposed. */
  plan(planId: string, state: PlanState): Promise<void>;
  /** A job of the plugin changed. */
  job(job: FrameJob): Promise<void>;
  /** The user changed the settings. */
  changeSettings(settings: JsonValue): Promise<void>;
  /** Lets the time pass; nothing in a test waits for a real clock. */
  pass(ms: number): Promise<void>;
  close(): void;
  /** What the screen asked of fdash so far, `saveState` left out. */
  readonly calls: readonly ScreenCall[];
  /** What it saved last with `savedState`; give it to the next `openScreen`. */
  readonly state: JsonValue | undefined;
  /** What is stored for the user. */
  readonly kv: ReadonlyMap<string, JsonValue>;
  readonly log: readonly string[];
}

/** Opens a screen of `ui` without fdash. */
export async function openScreen(
  definition: ScreenDefinition,
  options: OpenScreenOptions = {},
): Promise<OpenedScreen> {
  const { harness, files, onCall } = options;
  let settings: JsonValue = options.settings ?? {};
  const session = new TestSession(
    definition,
    options.kv ?? {},
    {
      ...(files === undefined ? {} : { files: files.map(screenFile) }),
      ...(options.state === undefined ? {} : { state: options.state }),
      locale: options.locale ?? "en",
    },
    { settings: () => settings, ...(harness === undefined ? {} : { stored: harness.kv }) },
  );
  const jobs = new TaskJobs(harness);
  const calls: ScreenCall[] = [];
  let known = 0;

  /** Answers what the screen asked for, asks for all rows, until nothing happens any more. */
  async function settle(): Promise<void> {
    for (;;) {
      const next: Said[] = [];
      for (const { calls: asked = [] } of session.updates.slice(known))
        for (const call of asked) next.push(await answerOf(call));
      known = session.updates.length;
      next.push(...jobs.take(), ...new ShownScreen(session.updates).missingRows());
      if (next.length > 0) await session.say(next);
      else if (!(await jobs.next())) return;
    }
  }
  async function answerOf(call: ScreenCall): Promise<Said> {
    if (call.name !== "saveState") calls.push(call);
    try {
      const own = await onCall?.(call);
      return { type: "answer", call: call.id, result: own ?? jobs.answer(call) ?? {} };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { type: "answer", call: call.id, error: { code: "PLUGIN_ERROR", message } };
    }
  }
  const say = async (...said: Said[]) => {
    await session.say(said);
    await settle();
  };
  const shown = () => new ShownScreen(session.updates);

  await session.pass(30);
  // An `open` or a first view that threw is the error of the test.
  await Promise.race([session.session.failed, Promise.resolve()]);
  await settle();
  return {
    get texts() {
      return shown().texts();
    },
    element: (type, label) => shown().element(type, label),
    rows: (table) => shown().rowsOf(table),
    press: (label, { row, table } = {}) => say(shown().press(label, row, table)),
    type: (label, value) => say({ type: "change", id: shown().field(label).id, value }),
    submit: (label) => say({ type: "submit", id: shown().field(label).id }),
    edit: (row, column, value, { table } = {}) => say(shown().edit(row, column, value, table)),
    open: (row, { table } = {}) => say(shown().open(row, table)),
    cursor: (row, { table } = {}) => say({ type: "cursor", ...shown().row(row, table) }),
    select: (row, selected, { table, to } = {}) =>
      say({
        type: "select",
        ...shown().row(row, table),
        ...(to === undefined ? {} : { to: shown().row(to, table).row }),
        selected,
      }),
    collapse: (row, collapsed, { table } = {}) =>
      say({ type: "collapse", ...shown().row(row, table), collapsed }),
    dismiss: () => say({ type: "dismiss", id: shown().inFront() }),
    drop: (dropped) => say({ type: "files", files: dropped.map(screenFile) }),
    plan: (planId, state) => say({ type: "plan", planId, state }),
    job: (job) => say({ type: "job", job }),
    changeSettings: (changed) => {
      settings = changed;
      return say({ type: "settings" });
    },
    pass: async (ms) => {
      await session.pass(ms);
      await settle();
    },
    close: () => session.session.close(),
    calls,
    get state() {
      return session.state;
    },
    get kv() {
      return new Map(session.kv);
    },
    log: session.log,
  };
}
