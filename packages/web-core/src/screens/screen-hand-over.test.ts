import type { CarriedScreen, ScreenUpdate } from "@fdash-app/contracts";
import { CarriedScreenSchema } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { Bench, started } from "../testing/screen-bench.ts";

const NOTHING_TO_LEAVE = () => undefined;

/** The screen as it leaves the window, in the form it travels in. */
async function handedOver(bench: Bench, leaveFields = NOTHING_TO_LEAVE): Promise<CarriedScreen | undefined> {
  const left = bench.client.handOver(leaveFields);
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
    const left = bench.client.handOver(() => {
      if (!isLeft) bench.client.session?.change("0", "Ada");
      isLeft = true;
    });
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

  it("ends its session when its tab is closed on the way", async () => {
    const bench = await started();
    await handedOver(bench);
    bench.client.close();
    expect(bench.closed).toEqual(["s1"]);
  });
});
