import type { ErrorBody, ScreenMessage, ScreenUpdate, WsServerMessage } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import type { ClientResult, CoreSignal } from "../ports/core-client.ts";
import type { ScreenNews } from "./notices.ts";
import { ScreenClient, type ScreenClientDeps } from "./screen-client.ts";
import type { ScreenHost } from "./screen-host.ts";

const OK = { ok: true as const, value: undefined };
const crash = (retryAfterMs?: number): ErrorBody => ({
  code: "PLUGIN_ERROR",
  message: "It ended",
  ...(retryAfterMs === undefined ? {} : { details: { retryAfterMs } }),
});

/** A core that notes what it is told, a clock moved by hand and a host that keeps a state. */
class Bench {
  readonly opened: { session: string; state: unknown }[] = [];
  readonly closed: string[] = [];
  readonly sent: { session: string; messages: readonly ScreenMessage[] }[] = [];
  state: unknown;
  /** What the next requests are answered with. */
  onOpen: ClientResult<undefined> = OK;
  onSend: ClientResult<undefined> = OK;
  answers:
    | ((messages: readonly ScreenMessage[]) => ClientResult<undefined> | Promise<ClientResult<undefined>>)
    | undefined;
  /** Told by fdash itself, after the tab was closed. */
  readonly told: ScreenNews[] = [];
  /** Requests that go on without the page. */
  outlived = 0;
  #now = 0;
  #timers: { at: number; run: () => void }[] = [];
  #listener: (signal: CoreSignal) => void = () => undefined;
  readonly client: ScreenClient;

  constructor(host: Partial<ScreenHost> = {}) {
    let ids = 0;
    const client = {
      openPluginScreen: async ({ body }: { body: { session: string; opening: { state?: unknown } } }) => {
        this.opened.push({ session: body.session, state: body.opening.state });
        return this.onOpen;
      },
      sendScreenMessages: async (
        { body }: { body: Bench["sent"][number] },
        { outlivesPage }: { outlivesPage?: boolean },
      ) => {
        this.sent.push(body);
        if (outlivesPage === true) this.outlived += 1;
        return this.answers?.(body.messages) ?? this.onSend;
      },
      closePluginScreen: async ({ query }: { query: { session: string } }) => {
        this.closed.push(query.session);
        return OK;
      },
      subscribe: (listener: (signal: CoreSignal) => void) => {
        this.#listener = listener;
        return () => undefined;
      },
    };
    this.client = new ScreenClient({
      client: client as unknown as ScreenClientDeps["client"],
      pluginId: "demo",
      screenId: "demo.one",
      host: {
        opening: () => ({ locale: "en", ...(this.state === undefined ? {} : { state: this.state }) }),
        saveState: (state: unknown) => {
          this.state = state ?? undefined;
          return null;
        },
        tell: (news: ScreenNews) => void this.told.push(news),
        ...host,
      } as ScreenHost,
      schedule: (ms, run) => {
        const timer = { at: this.#now + ms, run };
        this.#timers.push(timer);
        return () => {
          this.#timers = this.#timers.filter((each) => each !== timer);
        };
      },
      newId: () => {
        ids += 1;
        return `s${ids}`;
      },
    });
  }

  tell(session: string, payload: { update?: ScreenUpdate; ended?: { error?: ErrorBody } }): void {
    const message = { type: "screen.changed", version: 1, seq: 1, payload: { session, ...payload } };
    this.#listener({ type: "event", message: message as WsServerMessage });
  }

  settingsChanged(pluginId: string): void {
    const message = { type: "plugin.settings.changed", version: 1, seq: 1, payload: { pluginId } };
    this.#listener({ type: "event", message: message as WsServerMessage });
  }

  resync(): void {
    this.#listener({ type: "resync" });
  }

  draw(session: string, calls?: ScreenUpdate["calls"], version = 1): void {
    const elements: ScreenUpdate["elements"] = [
      { type: "screen", id: "root", children: ["0"] },
      { type: "textField", id: "0", label: "Name", value: "" },
    ];
    this.tell(session, {
      update: { version, answers: 0, whole: true, elements, ...(calls === undefined ? {} : { calls }) },
    });
  }

  answer(session: string, version: number, answers: number, value: string): void {
    const elements: ScreenUpdate["elements"] = [{ type: "textField", id: "0", label: "Name", value }];
    this.tell(session, { update: { version, answers, elements } });
  }

  async settle(): Promise<void> {
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
  }

  async pass(ms: number): Promise<void> {
    this.#now += ms;
    const due = this.#timers.filter(({ at }) => at <= this.#now);
    this.#timers = this.#timers.filter(({ at }) => at > this.#now);
    for (const { run } of due) run();
    await this.settle();
  }

  get phase() {
    return this.client.snapshot().phase;
  }

  get said() {
    return this.sent.flatMap(({ messages }) => messages);
  }
}

async function started(host: Partial<ScreenHost> = {}): Promise<Bench> {
  const bench = new Bench(host);
  bench.client.start();
  await bench.settle();
  bench.draw("s1");
  return bench;
}

describe("ScreenClient", () => {
  it("opens a session, hands on what the user does, and ends it", async () => {
    const bench = await started();
    expect(bench.phase.kind).toBe("open");
    bench.client.session?.change("0", "Ada");
    await bench.settle();
    expect(bench.said).toEqual([{ type: "change", id: "0", seen: 1, value: "Ada", n: 1 }]);
    bench.client.close();
    // The answer is still to come, and with it perhaps a word on the text.
    expect(bench.closed).toEqual([]);
    bench.answer("s1", 2, 1, "Ada");
    expect(bench.closed).toEqual(["s1"]);
    expect(bench.told).toEqual([]);
  });

  it("sends the last letters of a tab that is closed, and tells what got no answer", async () => {
    const bench = await started();
    bench.client.session?.change("0", "A");
    bench.client.session?.change("0", "Ada");
    bench.client.close();
    await bench.settle();
    bench.answer("s1", 2, 1, "A");
    await bench.settle();
    expect(bench.said.map((one) => one.type === "change" && one.value)).toEqual(["A", "Ada"]);
    expect(bench.closed).toEqual([]);
    await bench.pass(10_000);
    expect(bench.closed).toEqual(["s1"]);
    expect(bench.told).toMatchObject([{ kind: "notStored", label: "Name", text: "Ada" }]);
  });

  it("sends everything at once when the page goes away, also what is on its way", async () => {
    const bench = await started();
    bench.answers = () => new Promise(() => undefined);
    bench.client.session?.change("0", "A");
    await bench.settle();
    bench.client.session?.change("0", "Ada");
    bench.client.sendLast();
    expect(bench.sent.map(({ messages }) => messages.map(({ n }) => n))).toEqual([[1], [1, 2]]);
    expect(bench.outlived).toBe(1);
  });

  it("sends what was typed before the core answered the opening, as the screen is drawn already", async () => {
    const bench = new Bench();
    bench.onOpen = new Promise(() => undefined) as unknown as Bench["onOpen"];
    bench.client.start();
    bench.draw("s1");
    bench.client.session?.change("0", "Ada");
    await bench.settle();
    expect(bench.said).toMatchObject([{ type: "change", value: "Ada" }]);
  });

  it("puts back what was typed when the plugin crashed before its answer, and while it came back", async () => {
    const bench = await started();
    bench.client.session?.change("0", "Ada");
    await bench.settle();
    bench.tell("s1", { ended: { error: crash(100) } });
    expect(bench.client.session).toBeUndefined();
    bench.client.typing?.change("0", "Ada L");
    expect(bench.client.snapshot().view?.drafts.get("0")?.value).toBe("Ada L");
    await bench.pass(100);
    bench.draw("s2");
    await bench.settle();
    expect(bench.sent.at(-1)).toMatchObject({
      session: "s2",
      messages: [{ type: "change", id: "0", value: "Ada L" }],
    });
    expect(bench.client.snapshot().view?.notices).toEqual([]);
    // Perhaps it is this text that ends the plugin: it is not given to it a third time.
    bench.tell("s2", { ended: { error: crash(100) } });
    await bench.pass(200);
    bench.draw("s3");
    expect(bench.client.snapshot().view?.notices).toMatchObject([{ label: "Name", text: "Ada L" }]);
    expect(bench.client.snapshot().view?.drafts.size).toBe(0);
  });

  it("keeps what was typed when the plugin describes its screen wrongly on the way back", async () => {
    const bench = await started();
    bench.client.session?.change("0", "Ada");
    await bench.settle();
    bench.tell("s1", { ended: { error: crash() } });
    await bench.pass(500);
    bench.tell("s2", {
      update: {
        version: 1,
        answers: 0,
        whole: true,
        elements: [
          { type: "screen", id: "root", children: ["0"] },
          { type: "section", id: "0", title: "Itself", children: ["0"] },
        ],
      },
    });
    expect(bench.phase.kind).toBe("ended");
    expect(bench.client.isAhead).toBe(true);
    bench.client.retry(false);
    await bench.settle();
    bench.draw("s3");
    expect(bench.client.session?.view.drafts.get("0")?.value).toBe("Ada");
  });

  it("asks before the page goes away while what was typed cannot be sent", async () => {
    const bench = await started();
    bench.client.session?.change("0", "Ada");
    await bench.settle();
    expect(bench.client.isAhead).toBe(false);
    bench.onSend = { ok: false, error: { kind: "network", message: "offline" } };
    bench.answer("s1", 2, 1, "Ada");
    bench.client.session?.change("0", "Ada L");
    await bench.settle();
    expect(bench.client.isAhead).toBe(true);
    bench.onSend = OK;
    await bench.pass(2_000);
    expect(bench.client.isAhead).toBe(false);
  });

  it("tells what was typed when its field is not there again, until it comes", async () => {
    const bench = await started();
    bench.client.session?.change("0", "Ada");
    bench.tell("s1", { ended: {} });
    await bench.pass(500);
    const root = (...children: string[]) => ({ type: "screen" as const, id: "root", children });
    bench.tell("s2", { update: { version: 1, answers: 0, whole: true, elements: [root()] } });
    expect(bench.client.snapshot().view?.notices).toMatchObject([{ label: "Name", text: "Ada" }]);
    const field = { type: "textField" as const, id: "0", label: "Name", value: "" };
    bench.tell("s2", { update: { version: 2, answers: 0, elements: [field, root("0")] } });
    expect(bench.client.snapshot().view?.notices).toEqual([]);
    expect(bench.client.snapshot().view?.drafts.get("0")?.value).toBe("Ada");
  });

  it("tells the plugin that its settings changed, whoever changed them, and not those of another", async () => {
    const bench = await started();
    bench.settingsChanged("other");
    bench.settingsChanged("demo");
    await bench.settle();
    expect(bench.said).toEqual([{ type: "settings", n: 1 }]);
  });

  it("does not take what is told to another session", async () => {
    const bench = new Bench();
    bench.client.start();
    await bench.settle();
    bench.draw("other");
    expect(bench.phase.kind).toBe("opening");
  });

  it("opens again after its plugin crashed, with what it saved, and shows the last drawing until then", async () => {
    const bench = await started();
    bench.state = { step: 2 };
    bench.tell("s1", { ended: { error: crash(4_000) } });
    expect(bench.phase.kind).toBe("opening");
    expect(bench.client.snapshot().view).toBeDefined();
    expect(bench.client.session).toBeUndefined();
    await bench.pass(3_999);
    expect(bench.opened).toHaveLength(1);
    await bench.pass(1);
    expect(bench.opened[1]).toEqual({ session: "s2", state: { step: 2 } });
    bench.draw("s2");
    expect(bench.phase.kind).toBe("open");
  });

  it("says why a screen that told too much was opened again", async () => {
    const bench = await started();
    const message = "The plugin told 600 KiB";
    const error = { code: "PLUGIN_ERROR" as const, message, details: { tooMany: "bytes" } };
    bench.tell("s1", { ended: { error } });
    await bench.pass(500);
    bench.draw("s2");
    expect(bench.phase.kind).toBe("open");
    expect(bench.client.session?.view.notices).toEqual([{ n: 1, kind: "openedAgain", reason: message }]);
  });

  it("stops after four times and offers to begin anew without what it saved", async () => {
    const bench = await started();
    bench.state = { step: 9 };
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      bench.tell(`s${attempt}`, { ended: { error: crash(100) } });
      await bench.pass(5_000);
    }
    bench.tell("s5", { ended: { error: crash(100) } });
    expect(bench.phase).toMatchObject({ kind: "ended", mayBeginAnew: true });
    bench.client.retry(true);
    await bench.settle();
    expect(bench.opened.at(-1)).toEqual({ session: "s6", state: undefined });
  });

  it("shows why a screen does not open at all", async () => {
    const bench = new Bench();
    bench.client.start();
    await bench.settle();
    bench.tell("s1", { ended: { error: { code: "PLUGIN_ERROR", message: "No data" } } });
    expect(bench.phase).toMatchObject({ kind: "ended", error: { message: "No data" }, mayBeginAnew: false });
  });

  it("ends with the place when the plugin describes something wrong", async () => {
    const bench = await started();
    bench.tell("s1", { update: { version: 2, answers: 0, elements: [{ type: "table" }] } as never });
    expect(bench.phase).toMatchObject({ kind: "ended", error: { code: "PLUGIN_ERROR" } });
    expect(JSON.stringify(bench.phase)).toContain("elements.0");
  });

  it("opens a new session when the core does not know the old one", async () => {
    const bench = await started();
    bench.onSend = { ok: false, error: { kind: "api", code: "NOT_FOUND", message: "Gone" } } as never;
    bench.client.session?.change("0", "Ada");
    await bench.settle();
    await bench.pass(500);
    expect(bench.opened).toHaveLength(2);
  });

  it("sends the same messages again when the network failed", async () => {
    const bench = await started();
    bench.onSend = { ok: false, error: { kind: "network", message: "Offline" } } as never;
    bench.client.session?.change("0", "Ada");
    await bench.settle();
    bench.onSend = OK;
    await bench.pass(2_000);
    expect(bench.sent.map(({ messages }) => messages.map(({ n }) => n))).toEqual([[1], [1]]);
  });

  it("says that it is there while nothing happens", async () => {
    const bench = await started();
    await bench.pass(45_000);
    expect(bench.sent).toEqual([{ session: "s1", messages: [] }]);
  });

  it("answers what the plugin asks, and cancels only tasks of the plugin", async () => {
    const cancelled: string[] = [];
    const job = { taskId: "look", status: "running" } as const;
    const bench = await started({
      findJob: async (jobId) =>
        jobId === "gone" ? "gone" : ({ ...job, jobId, kind: jobId === "plan" ? "plan" : "task" } as never),
      cancelTask: async (jobId) => {
        cancelled.push(jobId);
        return OK;
      },
    });
    const calls = ["task", "plan", "gone"].map((jobId, id) => ({ name: "cancelTask" as const, id, jobId }));
    bench.tell("s1", { update: { version: 2, answers: 0, calls } });
    await bench.settle();
    expect(cancelled).toEqual(["task"]);
    // In whatever order: each answer names its call.
    const answers = bench.said
      .flatMap((message) => (message.type === "answer" ? [[message.call, message.error?.code]] : []))
      .sort();
    expect(answers).toEqual([
      [0, undefined],
      [1, "NOT_FOUND"],
      [2, "NOT_FOUND"],
    ]);
  });

  it("goes on without a message the core does not take, and tells what was typed", async () => {
    const bench = await started();
    const refused = {
      ok: false,
      error: { kind: "api", code: "VALIDATION_ERROR", message: "Too big" },
    } as const;
    bench.onSend = refused;
    bench.client.session?.change("0", "Ada");
    bench.client.localeChanged("cs");
    const { sent } = bench;
    // The core refuses a request for the one message in it that it does not take.
    bench.answers = (messages) => (messages.some(({ type }) => type === "change") ? refused : OK);
    await bench.settle();
    expect(bench.opened).toHaveLength(1);
    expect(bench.phase.kind).toBe("open");
    expect(sent.slice(-2).flatMap(({ messages }) => messages)).toEqual([
      { type: "repeat", n: 1 },
      { type: "locale", locale: "cs", n: 2 },
    ]);
    expect(bench.client.snapshot().view?.notices).toMatchObject([{ label: "Name", text: "Ada" }]);
  });

  it("asks for the whole screen after every reconnect, and does a call that comes again once", async () => {
    let asked = 0;
    const bench = await started({
      chooseFiles: async () => {
        asked += 1;
        return [];
      },
    });
    bench.resync();
    bench.resync();
    await bench.settle();
    expect(bench.said.map(({ type }) => type)).toEqual(["repeat", "repeat"]);
    const calls = [{ name: "chooseFiles" as const, id: 1 }];
    bench.tell("s1", { update: { version: 2, answers: 1, calls } });
    bench.draw("s1", calls, 3);
    await bench.settle();
    expect(asked).toBe(1);
  });

  it("ends a screen that cannot be drawn, for the plugin's own reasons or while it is drawn", async () => {
    const bench = await started();
    const elements = [{ type: "section", id: "0", title: "One", children: ["0"] }] as never;
    bench.tell("s1", { update: { version: 2, answers: 0, elements } });
    expect(JSON.stringify(bench.phase)).toContain("more than one place");
    expect(bench.closed).toEqual(["s1"]);
    const other = await started();
    other.client.notDrawn("Too much recursion");
    expect(other.phase).toMatchObject({ kind: "ended" });
    expect(JSON.stringify(other.phase)).toContain("Too much recursion");
  });
});
