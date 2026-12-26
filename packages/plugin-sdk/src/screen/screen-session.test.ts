import type { ScreenElement, ScreenUpdate } from "@fdash-app/contracts";
import { describe, expect, expectTypeOf, it } from "vitest";
import { TestSession } from "../testing/test-session.ts";
import type { ScreenContext } from "./screen.ts";
import { type ScreenDefinition, screen } from "./screen.ts";
import { ui } from "./ui.ts";

/** All elements as the user interface has them after the updates. */
function shown(updates: readonly ScreenUpdate[]): Map<string, ScreenElement> {
  const elements = new Map<string, ScreenElement>();
  for (const update of updates) {
    if (update.whole) elements.clear();
    for (const element of update.elements ?? []) elements.set(element.id, element);
    for (const id of update.removed ?? []) elements.delete(id);
  }
  return elements;
}

const textOf = (test: TestSession, id: string) => {
  const element = shown(test.updates).get(id);
  return element !== undefined && "text" in element ? element.text : undefined;
};

async function opened(definition: ScreenDefinition, opening = {}): Promise<TestSession> {
  const test = new TestSession(definition, {}, opening);
  await test.pass(30);
  return test;
}

const press = (id: string, seen?: number) =>
  ({ type: "press", id, ...(seen === undefined ? {} : { seen }) }) as const;

describe("what the user did to an element that is another one by now", () => {
  it("does not count: the button got another label", async () => {
    let deleted = 0;
    let step = 0;
    const test = await opened(
      screen(() => () => [
        step === 0
          ? ui.button("Next", () => {
              step = 1;
            })
          : ui.button("Delete", () => {
              deleted += 1;
            }),
      ]),
    );
    await test.say([press("0"), press("0")]);
    await test.say([press("0", 1)]);
    expect(deleted).toBe(0);
    await test.say([press("0")]);
    expect(deleted).toBe(1);
  });

  it("does not count in the next step, although the button there has the same label", async () => {
    let step = 0;
    const next = () => {
      step += 1;
    };
    const test = await opened(screen(() => () => ui.step(`${step}`, [ui.button("Next", next)])));
    await test.say([press(":0/0"), press(":0/0")]);
    expect(step).toBe(1);
  });

  it("does not write what was typed into the field after it", async () => {
    let isFolder = false;
    const typed: string[] = [];
    const field = (label: string) => ui.textField(label, "", (text) => void typed.push(`${label}: ${text}`));
    let redrawn: () => void = () => undefined;
    const test = await opened(
      screen(({ redraw }) => {
        redrawn = redraw;
        return () => [field(isFolder ? "Folder to delete" : "Name")];
      }),
    );
    isFolder = true;
    redrawn();
    await test.say([{ type: "change", id: "0", value: "Ada" }]);
    expect(typed).toEqual([]);
  });

  it("counts when only the text of the table changed", async () => {
    let selected = 0;
    const test = await opened(
      screen(() => () => [
        ui.table(`${selected} selected`, ["a"], {
          rowKey: (row) => row,
          columns: [{ title: "Name", value: (row) => row }],
          selected: () => selected > 0,
          onSelect: () => {
            selected += 1;
          },
        }),
      ]),
    );
    await test.say([{ type: "select", id: "0", row: "a", selected: true }]);
    await test.say([{ type: "select", id: "0", row: "a", selected: true, seen: 1 }]);
    expect(selected).toBe(2);
  });
});

describe("a failure", () => {
  const table = (rows: readonly string[]) =>
    ui.table("Names", rows, {
      rowKey: (row) => row,
      columns: [{ title: "Name", value: (row) => row }],
      onOpen: () => {
        throw new Error("No such file");
      },
    });

  it("without a place of its own stays until the user does something else", async () => {
    const test = await opened(
      screen(({ savedState }) => {
        const saved = savedState({ opened: 0 });
        return () => {
          saved.opened += 1;
          return [table(["a"])];
        };
      }),
    );
    await test.say([{ type: "open", id: "0", row: "a" }], 1000);
    expect(textOf(test, "failure")).toBe("No such file");
    const job = {
      jobId: "j",
      kind: "task",
      taskId: "other",
      status: "running",
      progress: { phase: "working", bytesDone: 0, itemsDone: 0 },
    } as const;
    await test.say([{ type: "job", job }]);
    expect(textOf(test, "failure")).toBe("No such file");
    await test.say([press("failure.close")]);
    expect(textOf(test, "failure")).toBeUndefined();
  });

  it("goes with its button, and one of a button that is gone stands above all", async () => {
    let fail: (error: Error) => void = () => undefined;
    let isOther = false;
    const work = () =>
      new Promise<void>((_, reject) => {
        fail = reject;
      });
    const test = await opened(
      screen(({ redraw }) => {
        const show = () => {
          isOther = true;
          redraw();
        };
        return () => (isOther ? [ui.text("Next")] : [ui.button("Import", work), ui.button("Go on", show)]);
      }),
    );
    await test.say([press("0"), press("1")]);
    fail(new Error("No space left"));
    await test.pass(30);
    expect(textOf(test, "failure")).toBe("No space left");
  });
});

describe("a view that throws", () => {
  it("ends the screen when nothing was drawn yet", async () => {
    const test = new TestSession(
      screen(() => () => {
        throw new Error("No rows");
      }),
      {},
      {},
    );
    await expect(test.session.failed).rejects.toThrow("No rows");
  });

  it("leaves the last drawing with the reason above it, and goes on when it can", async () => {
    let rows = ["a", "b"];
    const test = await opened(
      screen(() => () => [
        ui.table("Names", rows, {
          rowKey: (row) => row,
          columns: [{ title: "Name", value: (row) => row }],
        }),
        ui.button("Twice", () => {
          rows = [...rows, "a"];
        }),
        ui.button("Once", () => {
          rows = ["a"];
        }),
      ]),
    );
    await test.say([press("1")]);
    expect(textOf(test, "problem")).toBe(
      "The screen could not be drawn again: Two rows of the table 'Names' have the key 'a'; give each a `key` of its own",
    );
    expect(shown(test.updates).get("0")).toMatchObject({ rowCount: 2 });
    await test.say([press("2")]);
    expect(textOf(test, "problem")).toBeUndefined();
    expect(shown(test.updates).get("0")).toMatchObject({ rowCount: 1 });
  });

  it("finds two rows with one key, however far apart they are", async () => {
    const rows = Array.from({ length: 5000 }, (_, index) => ({ id: index === 4999 ? 0 : index }));
    const columns = [{ title: "Id", value: (row: { id: number }) => row.id }];
    const test = new TestSession(
      screen(() => () => [ui.table("Many", rows, { rowKey: (row) => row.id, columns })]),
      {},
      {},
    );
    await expect(test.session.failed).rejects.toThrow("Two rows of the table 'Many' have the key '0'");
  });
});

describe("more than a screen can take", () => {
  const long = "ž".repeat(900);

  it("leaves the screen as it was, tells the user why, and the log how much it was", async () => {
    let isAll = false;
    const files = Array.from({ length: 700 }, (_, at) => `${at} ${long}`);
    const test = await opened(
      screen(() => () => [
        ui.button("Move", () => {
          isAll = !isAll;
        }),
        ui.text("Music"),
        ...(isAll ? files.map((file) => ui.text(file)) : []),
      ]),
    );
    const [answer] = await test.say([press("0")]);
    expect(answer?.answers).toBe(1);
    expect(textOf(test, "problem")).toBe(
      "The screen could not be drawn again: What changed is 1263 KiB, and a screen can take 512 KiB at once",
    );
    expect(shown(test.updates).get("1")).toMatchObject({ text: "Music" });
    await test.say([{ type: "settings" }]);
    expect(test.log.filter((line) => line.includes("1263 KiB"))).toHaveLength(1);
    await test.say([press("0")]);
    expect(textOf(test, "problem")).toBeUndefined();
  });

  it("ends with the reason when there is nothing to leave", async () => {
    const texts = Array.from({ length: 700 }, (_, at) => ui.text(`${at} ${long}`));
    const test = new TestSession(
      screen(() => () => texts),
      {},
      {},
    );
    await expect(test.session.failed).rejects.toThrow("a screen can take 512 KiB at once");
  });

  it("says at the button that the input of a task is too long, and sends the others one by one", async () => {
    const input = (count: number) => Array.from({ length: count }, (_, at) => `${at} ${long}`);
    const test = await opened(
      screen(({ startTask }) => () => [
        ui.button("Move all", async () => void (await startTask("move", input(400)))),
        ui.button("Move some", () => {
          for (const _ of [1, 2, 3]) void startTask("move", input(150));
        }),
      ]),
    );
    await test.say([press("0")]);
    expect(shown(test.updates).get("0")).toMatchObject({
      error: "The input of the task is 706 KiB, and a screen can take 512 KiB at once",
    });
    const before = test.updates.length;
    await test.say([press("1")]);
    expect(test.updates.slice(before).map(({ calls = [] }) => calls.length)).toEqual([1, 1, 1]);
  });
});

it("a savedState that is too large is told until it fits again", async () => {
  const test = await opened(
    screen(({ savedState }) => {
      const saved = savedState({ text: "" });
      return () => [
        ui.textField("Text", saved.text, (typed) => {
          saved.text = typed.repeat(10);
        }),
      ];
    }),
  );
  await test.say([{ type: "change", id: "0", value: "x".repeat(10_000) }], 1000);
  expect(textOf(test, "problem")).toMatch(/savedState/);
  await test.say([{ type: "change", id: "0", value: "y" }], 0);
  expect(textOf(test, "problem")).toMatch(/savedState/);
  await test.pass(1000);
  expect(textOf(test, "problem")).toBeUndefined();
  expect(test.state).toEqual({ text: "yyyyyyyyyy" });
});

describe("the types", () => {
  it("say what a handler gets and do not take one that does nothing", () => {
    const save = async () => undefined;
    ui.button("Save", save);
    // @ts-expect-error A function that is answered instead of called.
    ui.button("Never saves", () => save);
    // @ts-expect-error A comparison instead of an assignment.
    ui.textField("Never changes", "", (typed) => typed === "");
    ui.numberField("Any", 1, (typed) => void expectTypeOf(typed).toEqualTypeOf<number | undefined>());
    ui.numberField("Needed", 1, (typed) => void expectTypeOf(typed).toEqualTypeOf<number>(), {
      required: true,
    });
    const isNeeded: boolean = Math.random() > 2;
    ui.numberField("Perhaps", 1, (typed) => void expectTypeOf(typed).toEqualTypeOf<number | undefined>(), {
      required: isNeeded,
    });
    // @ts-expect-error A row is known by a text or a number, not by an object, which two equal ones do not share.
    ui.table("Rows", [{ path: {} }], { columns: [], rowKey: (row) => row.path });
    ui.table("Rows", [{ year: 1 }], {
      rowKey: (row) => row.year,
      columns: [
        {
          title: "Text",
          value: (row) => row.year,
          onEdit: (_, typed) => void expectTypeOf(typed).toBeString(),
        },
        {
          title: "Number",
          kind: "number",
          value: (row) => row.year,
          onEdit: (_, typed) => void expectTypeOf(typed).toEqualTypeOf<number | undefined>(),
        },
        {
          title: "Needed",
          kind: "number",
          required: true,
          value: (row) => row.year,
          onEdit: (_, typed) => void expectTypeOf(typed).toEqualTypeOf<number>(),
        },
      ],
    });
    expectTypeOf<ScreenContext["savedState"]>().toBeFunction();
  });
});

it("a footer stands once and in the screen itself", async () => {
  const twice = screen(() => () => [ui.footer([]), ui.footer([])]);
  await expect(new TestSession(twice, {}, {}).session.failed).rejects.toThrow("A screen has one footer");
  const inside = screen(() => () => [ui.section("Part", [ui.footer([])])]);
  await expect(new TestSession(inside, {}, {}).session.failed).rejects.toThrow("in the screen itself");
});

it("tells of plans and settings, and hands paths on as they came", async () => {
  const heard: string[] = [];
  const path = {
    rootId: "a",
    mount: { source: { rootId: "a", segments: ["x.zip"] }, providerId: "zip" },
    segments: ["b", { bytes: "ff" }],
  };
  const test = await opened(
    screen(({ files, onPlan, onSettingsChanged, showFile }) => {
      onPlan((planId, state) => void heard.push(`${planId} ${state}`));
      onSettingsChanged(() => void heard.push("settings"));
      return () => [ui.button("Show", () => files?.[0] && showFile(files[0].path, { open: true }))];
    }),
    { files: [{ path, displayName: "b", kind: "file" }] },
  );
  await test.say([{ type: "plan", planId: "p", state: "closed" }, { type: "settings" }, press("0")]);
  expect(heard).toEqual(["p closed", "settings"]);
  expect(test.updates.flatMap(({ calls = [] }) => calls)).toEqual([
    { name: "showFile", id: 1, path, open: true },
  ]);
});

it("tells the author once to name an element whose label changed under the user", async () => {
  let count = 0;
  const test = await opened(
    screen(() => () => [
      ui.textField("Name", "", () => {
        count += 1;
      }),
      ui.button(`Write ${count}`, () => undefined),
    ]),
  );
  const letter = { type: "change", id: "0", value: "a" } as const;
  await test.say([letter, press("1")]);
  await test.say([letter, press("1")]);
  const told = test.log.filter((line) => line.includes("Give it a `key`"));
  expect(told).toEqual([expect.stringContaining("'Write 0' became 'Write 1'")]);
});

it("a task that nobody knows any more has ended, nobody can say how", async () => {
  const seen: unknown[] = [];
  const test = await opened(
    screen(({ followTask }) => {
      const task = followTask("j", "Importing");
      return () => {
        seen.push([task.status, task.isRunning]);
        return [ui.progress(task)];
      };
    }),
  );
  await test.say([{ type: "answer", call: 1, error: { code: "NOT_FOUND", message: "No" } }]);
  expect(seen.at(0)).toEqual(["queued", true]);
  expect(seen.at(-1)).toEqual(["unknown", false]);
});
