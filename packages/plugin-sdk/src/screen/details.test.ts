import { expect, it } from "vitest";
import { TestSession } from "../testing/test-session.ts";
import { screen } from "./screen.ts";
import { ui } from "./ui.ts";

/** Names shown one at a time; `Next` is a button of the details. */
async function names() {
  const stored: string[] = [];
  let at = 0;
  const view = screen((context) => {
    context.onFilesDropped(() => {
      at += 1;
    });
    return () => [
      ui.split([ui.text("All")], {
        key: at,
        title: "Name",
        onClose: () => undefined,
        parts: [ui.textField("Name", `name ${at}`, (typed) => void stored.push(`${at} ${typed}`))],
        actions: [ui.button("Store", () => void stored.push(`${at} pressed`))],
      }),
      ui.button("Other", () => undefined),
    ];
  });
  const test = new TestSession(view, {}, {});
  await test.pass(30);
  const all = () => test.updates.flatMap(({ elements = [] }) => elements);
  const field = () => all().findLast(({ type }) => type === "textField")?.id ?? "";
  const store = () => all().find((one) => one.type === "button" && one.label === "Store")?.id ?? "";
  const banner = () => {
    const last = all().findLast((one) => one.type === "banner");
    return last?.type === "banner" ? last.text : undefined;
  };
  return { test, stored, field, store, banner };
}

it("a text typed for one record is not written into the next one, which has the same field at the same place", async () => {
  const { test, stored, field, banner } = await names();
  const first = field();
  await test.say([
    { type: "files", files: [] },
    { type: "change", id: first, value: "Ada" },
  ]);
  expect(field()).not.toBe(first);
  expect(stored).toEqual([]);
  expect(banner()).toContain("not stored: Ada");
  await test.say([{ type: "change", id: field(), value: "Grace" }]);
  expect(stored).toEqual(["1 Grace"]);
});

it("a lost text is told until the user puts it away, also when it comes long after its record went", async () => {
  const { test, field, banner } = await names();
  const first = field();
  await test.say([{ type: "files", files: [] }]);
  await test.say([{ type: "files", files: [] }]);
  await test.say([
    { type: "change", id: first, value: "Ada", seen: 1 },
    { type: "press", id: "1" },
  ]);
  expect(banner()).toContain("not stored: Ada");
  const removed = (updates: typeof test.updates) => updates.flatMap(({ removed: gone = [] }) => gone);
  expect(removed(await test.say([{ type: "press", id: "1" }]))).toEqual([]);
  expect(removed(await test.say([{ type: "press", id: "failure.close" }]))).toContain("failure");
});

it("a button below the details stays the same one, but a press meant for another record does not count", async () => {
  const { test, stored, store } = await names();
  await test.say([
    { type: "files", files: [] },
    { type: "press", id: store() },
  ]);
  expect(stored).toEqual([]);
  await test.say([{ type: "press", id: store() }]);
  expect(stored).toEqual(["1 pressed"]);
});

it("records with long names get different fields, and the same records in another order the same ones", async () => {
  const keys = ["a", "b"].map((end) => "x".repeat(500) + end);
  let key: readonly string[] = [keys[0] ?? ""];
  const view = screen((context) => {
    context.onFilesDropped(() => {
      key = key.length === 1 ? keys : [...key].reverse();
    });
    return () => [ui.split([], { key, title: "", onClose: () => undefined, parts: [ui.text("One")] })];
  });
  const test = new TestSession(view, {}, {});
  await test.pass(30);
  const id = () => {
    const split = test.updates
      .flatMap(({ elements = [] }) => elements)
      .findLast(({ type }) => type === "split");
    return split?.type === "split" ? split.details?.children[0] : undefined;
  };
  const one = id();
  await test.say([{ type: "files", files: [] }]);
  const both = id();
  expect(both).not.toBe(one);
  await test.say([{ type: "files", files: [] }]);
  expect(id()).toBe(both);
});

it("a view that throws while a lost text is told leaves nothing behind that stands nowhere", async () => {
  let isBroken = false;
  const view = screen(({ onFilesDropped }) => {
    onFilesDropped(() => {
      isBroken = !isBroken;
    });
    return () => {
      if (isBroken) throw new Error("No data");
      return [ui.button("One", () => undefined)];
    };
  });
  const test = new TestSession(view, {}, {});
  await test.pass(30);
  await test.say([{ type: "change", id: "9", value: "Ada" }]);
  const [broken] = await test.say([{ type: "files", files: [] }]);
  expect(broken?.removed).toEqual(["failure", "failure.close"]);
  const [again] = await test.say([{ type: "files", files: [] }]);
  expect(again?.elements?.map(({ id }) => id)).toEqual(["failure", "failure.close", "root"]);
  expect(JSON.stringify(again?.elements)).toContain("not stored: Ada");
});

it("asks again for what it has no answer to when the user interface lost something", async () => {
  const chosen: number[] = [];
  const view = screen(({ chooseFiles }) => () => [
    ui.button("Add", async () => void chosen.push((await chooseFiles()).length)),
  ]);
  const test = new TestSession(view, {}, {});
  await test.pass(30);
  const calls = (updates: typeof test.updates) => updates.flatMap((update) => update.calls ?? []);
  const [asked] = calls(await test.say([{ type: "press", id: "0" }]));
  expect(asked?.name).toBe("chooseFiles");
  expect(calls(await test.say([{ type: "repeat" }]))).toEqual([asked]);
  await test.say([{ type: "answer", call: asked?.id ?? 0, result: { files: [] } }]);
  expect(chosen).toEqual([0]);
  expect(calls(await test.say([{ type: "repeat" }]))).toEqual([]);
});

it("tells the author when typing changed the key of the details", async () => {
  const file = { path: "old.txt" };
  const view = screen(() => () => [
    ui.split([], {
      key: file.path,
      title: "File",
      onClose: () => undefined,
      parts: [
        ui.textField("Name", file.path, (typed) => {
          file.path = typed;
        }),
      ],
    }),
  ]);
  const test = new TestSession(view, {}, {});
  await test.pass(30);
  const field = () =>
    test.updates.flatMap(({ elements = [] }) => elements).findLast(({ type }) => type === "textField")?.id ??
    "";
  await test.say([{ type: "change", id: field(), value: "new.txt" }]);
  await test.say([{ type: "change", id: field(), value: "newer.txt" }]);
  const warnings = test.log.filter((line) => line.startsWith("warn"));
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toContain("changed while 'Name' was typed into");
});

it("a dialog is on its way out while its `onClose` works", async () => {
  let isOpen = true;
  let close: () => void = () => undefined;
  const view = screen(() => () => [
    isOpen &&
      ui.dialog("Sure?", [], async () => {
        await new Promise<void>((resolve) => {
          close = resolve;
        });
        isOpen = false;
      }),
    ui.button("Other", () => undefined),
  ]);
  const test = new TestSession(view, {}, {});
  await test.pass(30);
  const [closed] = await test.say([{ type: "dismiss", id: "0" }]);
  expect(closed?.elements).toMatchObject([{ type: "dialog", busy: true }]);
  close();
  await test.pass(30);
  expect(test.updates.at(-1)?.removed).toEqual(["0"]);
});
