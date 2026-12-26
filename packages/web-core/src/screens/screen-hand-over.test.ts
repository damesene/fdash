import type { CarriedScreen, ScreenUpdate } from "@fdash-app/contracts";
import { CarriedScreenSchema } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { OpenDialogs } from "../plugins/open-dialogs.ts";
import { Bench, crash, started } from "../testing/screen-bench.ts";

const NOTHING_TO_LEAVE = {
  leaveFields: () => undefined,
  dialogs: new OpenDialogs(() => () => undefined),
};

/** The screen as it leaves the window, in the form it travels in. */
async function handedOver(bench: Bench, how = NOTHING_TO_LEAVE): Promise<CarriedScreen | undefined> {
  const left = bench.client.handOver(how);
  await bench.settle();
  const { screen } = (await left) ?? {};
  return screen === undefined ? undefined : CarriedScreenSchema.parse(JSON.parse(JSON.stringify(screen)));
}

/** Another window that goes on with it, and its plugin draws. */
async function goingOn(
  screen: CarriedScreen | undefined,
  update: Partial<ScreenUpdate> = {},
): Promise<Bench> {
  const bench = new Bench();
  bench.client.start(screen);
  await bench.settle();
  bench.tell("s1", { update: { ...FORM, answers: (screen?.said ?? 0) + 1, ...update } });
  await bench.settle();
  return bench;
}

const FORM: ScreenUpdate = {
  version: 9,
  answers: 0,
  whole: true,
  elements: [
    { type: "screen", id: "root", children: ["0", "year", "list", "more"] },
    { type: "textField", id: "0", label: "Name", value: "" },
    { type: "textField", id: "year", label: "Year", value: "1959", kind: "number" },
    { type: "section", id: "more", title: "More", children: [] },
    { type: "table", id: "list", label: "List", columns: [{ key: "a", title: "A" }], rowCount: 3 },
  ],
  rows: [{ table: "list", from: 0, rows: ["x", "y", "z"].map((key) => ({ key, cells: [key] })) }],
};

/** The form drawn in the first window. */
async function form(): Promise<Bench> {
  const bench = await started();
  bench.tell("s1", { update: { ...FORM, version: 2 } });
  return bench;
}

describe("a described screen that moves to another window", () => {
  it("goes on in its session: no other one is opened, and messages are counted on", async () => {
    const bench = await started();
    bench.client.session?.change("0", "Ada");
    await bench.settle();
    bench.answer("s1", 2, 1, "Ada");
    const screen = await handedOver(bench);
    expect(screen).toMatchObject({ session: "s1", said: 1, texts: [] });
    expect([bench.phase.kind, bench.closed]).toEqual(["moving", []]);
    const other = new Bench();
    other.client.start(screen);
    await other.settle();
    expect(other.said).toEqual([{ type: "repeat", n: 2 }]);
    other.draw("s1");
    expect([other.phase.kind, other.opened]).toEqual(["open", []]);
    bench.client.release();
    bench.client.close();
    expect([bench.closed, bench.client.isFinished]).toEqual([[], true]);
  });

  it("waits until everything typed is answered, also what counts when its field is left", async () => {
    const bench = await started();
    bench.client.session?.change("0", "A");
    let isLeft = false;
    const leaveFields = () => {
      if (!isLeft) bench.client.session?.change("0", "Ada");
      isLeft = true;
    };
    const left = bench.client.handOver({ ...NOTHING_TO_LEAVE, leaveFields });
    await bench.settle();
    expect(isLeft).toBe(false);
    bench.answer("s1", 2, 1, "A");
    await bench.settle();
    expect([isLeft, bench.phase.kind]).toEqual([true, "open"]);
    bench.answer("s1", 3, 2, "Ada");
    await bench.settle();
    expect((await left)?.screen).toMatchObject({ said: 2, texts: [] });
  });

  it("stays when the plugin does not answer in time, as if nothing had been asked", async () => {
    const bench = await started();
    bench.client.session?.change("0", "Ada");
    const left = bench.client.handOver(NOTHING_TO_LEAVE);
    await bench.settle();
    await bench.pass(10_000);
    expect(await left).toBeUndefined();
    bench.answer("s1", 2, 1, "Ada");
    expect(bench.phase.kind).toBe("open");
    bench.client.session?.change("0", "Ada L.");
    await bench.settle();
    expect(bench.said.at(-1)).toMatchObject({ value: "Ada L.", n: 2 });
  });

  it("does not leave while fdash does something for the plugin, which would be done twice", async () => {
    let answer: (started: unknown) => void = () => undefined;
    const bench = await started({
      startTask: () =>
        new Promise((resolve) => {
          answer = resolve as typeof answer;
        }),
    });
    bench.draw("s1", [{ id: 1, name: "startTask", taskId: "t", input: null }], 2);
    const left = bench.client.handOver(NOTHING_TO_LEAVE);
    await bench.settle();
    expect(bench.phase.kind).toBe("open");
    answer({ ok: true, value: { id: "j1" } });
    await bench.settle();
    expect((await left)?.screen?.said).toBeGreaterThan(0);
  });

  it("takes along what the plugin did not take, where the cursor stands and what is folded", async () => {
    const bench = await form();
    const { session } = bench.client;
    session?.change("year", "19x");
    session?.cursorTo("list", 2);
    session?.fold("more", true);
    session?.tell({ kind: "pasteCut", taken: 1, lines: 2 });
    const screen = await handedOver(bench);
    const { view } = (await goingOn(screen)).client.snapshot();
    expect(view?.drafts.get("year")).toEqual({ value: "19x", problem: { kind: "number" } });
    expect(view?.tables.get("list")?.cursor).toEqual({ at: 2, row: "z" });
    expect(view?.folded.get("more")).toBe(true);
    expect(view?.notices).toEqual([{ n: 1, kind: "pasteCut", taken: 1, lines: 2 }]);
  });

  it("tells a text whose field is gone on the way", async () => {
    const bench = await form();
    bench.client.session?.change("year", "19x");
    const screen = await handedOver(bench);
    const elements: ScreenUpdate["elements"] = [{ type: "screen", id: "root", children: [] }];
    const other = await goingOn(screen, { elements, rows: [] });
    expect(other.client.snapshot().view?.notices).toMatchObject([{ kind: "notStored", text: "19x" }]);
  });

  it("goes on in its window when the other one did not take it", async () => {
    const bench = await started();
    const screen = await handedOver(bench);
    bench.client.stay();
    await bench.settle();
    expect(bench.said).toEqual([{ type: "repeat", n: (screen?.said ?? 0) + 1 }]);
    bench.draw("s1", undefined, 5);
    expect(bench.phase.kind).toBe("open");
    expect(bench.opened).toHaveLength(1);
  });

  it("is opened with what it saved, and with the texts, when the core has closed its session meanwhile", async () => {
    const bench = await form();
    bench.client.session?.change("year", "19x");
    const screen = await handedOver(bench);
    const other = new Bench();
    other.onSend = { ok: false, error: { kind: "api", code: "NOT_FOUND", message: "gone" } } as never;
    other.client.start(screen);
    await other.settle();
    other.onSend = { ok: true, value: undefined };
    await other.pass(500);
    expect(other.opened).toHaveLength(1);
    const session = other.opened[0]?.session ?? "";
    other.tell(session, { update: { ...FORM, version: 1 } });
    expect(other.client.snapshot().view?.drafts.get("year")?.value).toBe("19x");
  });

  it("does not leave from under a dialog, nor while one is on its way", async () => {
    const dialogs = new OpenDialogs(() => () => undefined);
    const bench = await started();
    let open: () => void = () => undefined;
    void dialogs.during(
      new Promise<void>((resolve) => {
        open = resolve;
      }),
    );
    const left = bench.client.handOver({ ...NOTHING_TO_LEAVE, dialogs });
    await bench.settle();
    expect(bench.phase.kind).toBe("open");
    dialogs.set("preview", true);
    open();
    await bench.settle();
    expect(bench.phase.kind).toBe("open");
    dialogs.set("preview", false);
    expect(bench.phase.kind).toBe("moving");
    expect((await left)?.screen?.session).toBe("s1");
  });

  it("is opened anew with the texts when nothing is heard of its session: the other window went on in it", async () => {
    const bench = await form();
    bench.client.session?.change("year", "19x");
    const screen = await handedOver(bench);
    const other = new Bench();
    other.client.start(screen);
    await other.pass(9_999);
    expect([other.phase.kind, other.opened]).toEqual(["moving", []]);
    await other.pass(1);
    await other.pass(500);
    const session = other.opened[0]?.session ?? "";
    other.tell(session, { update: { ...FORM, version: 1 } });
    expect(other.phase.kind).toBe("open");
    expect(other.client.snapshot().view?.drafts.get("year")?.value).toBe("19x");
    // The limit was for its arrival.
    await other.pass(60_000);
    expect(other.opened).toHaveLength(1);
  });

  it("waits longer while the core is not reached", async () => {
    const screen = await handedOver(await started());
    const other = new Bench();
    other.onSend = { ok: false, error: { kind: "network", message: "gone" } };
    other.client.start(screen);
    await other.settle();
    for (let second = 0; second < 30; second += 1) await other.pass(1_000);
    expect([other.phase.kind, other.opened]).toEqual(["moving", []]);
    other.onSend = { ok: true, value: undefined };
    await other.pass(2_000);
    other.draw("s1", undefined, 5);
    expect(other.phase.kind).toBe("open");
  });

  it("ends its session when its tab is closed on the way", async () => {
    const bench = await started();
    await handedOver(bench);
    bench.client.close();
    expect(bench.closed).toEqual(["s1"]);
  });
});

/** A screen whose plugin described nonsense after it had refused a text. */
async function ended(): Promise<Bench> {
  const bench = await started();
  bench.client.session?.change("0", "bad");
  await bench.settle();
  const elements: ScreenUpdate["elements"] = [
    { type: "textField", id: "0", label: "Name", value: "", error: "no", refused: true },
  ];
  bench.tell("s1", { update: { version: 2, answers: 1, elements } });
  bench.client.session?.tell({ kind: "openedAgain", reason: "It ended" });
  bench.tell("s1", { update: { version: 3, answers: 1, elements: [{ type: "nonsense" }] as never } });
  expect([bench.phase.kind, bench.client.isAhead]).toEqual(["ended", true]);
  return bench;
}

describe("a described screen that ended and moves to another window", () => {
  it("takes along what was typed and told, and keeps nobody in its window", async () => {
    const bench = await ended();
    const handed = await bench.client.handOver(NOTHING_TO_LEAVE);
    expect(handed).toEqual({
      typed: {
        texts: [{ id: "0", type: "textField", label: "Name", value: "bad" }],
        notices: [{ n: 1, kind: "openedAgain", reason: "It ended" }],
      },
    });
    expect([bench.phase.kind, bench.client.isAhead]).toEqual(["moving", false]);
    bench.client.release();
    expect(bench.told).toEqual([]);
  });

  it("is as it was when the other window did not take it", async () => {
    const bench = await ended();
    const before = bench.phase;
    await bench.client.handOver(NOTHING_TO_LEAVE);
    bench.client.stay();
    expect([bench.phase, bench.client.isAhead]).toEqual([before, true]);
    bench.client.retry(false);
    await bench.settle();
    bench.draw("s2");
    expect(bench.client.snapshot().view?.drafts.get("0")?.value).toBe("bad");
  });

  it("goes while it was waited for", async () => {
    const bench = await started();
    bench.client.session?.change("0", "Ada");
    const left = bench.client.handOver(NOTHING_TO_LEAVE);
    await bench.settle();
    bench.tell("s1", { update: { version: 2, answers: 0, elements: [{ type: "nonsense" }] as never } });
    // The plugin never answered it, so closing the tab still tells it.
    expect((await left)?.typed?.texts).toMatchObject([{ value: "Ada", isWaiting: true }]);
  });

  it("tells a text that has no sure place any more", async () => {
    const bench = await started();
    bench.client.session?.change("0", "Ada");
    await bench.settle();
    // It was there each time the plugin ended.
    for (let time = 0; time < 6 && bench.phase.kind !== "ended"; time += 1) {
      bench.tell(bench.opened.at(-1)?.session ?? "", { ended: { error: crash() } });
      await bench.pass(10_000);
    }
    const typed = (await bench.client.handOver(NOTHING_TO_LEAVE))?.typed;
    const all = [...(typed?.texts.map(({ value }) => value) ?? []), ...(typed?.notices ?? [])];
    expect(JSON.stringify(all)).toContain("Ada");
  });
});
