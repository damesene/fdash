import { SCREEN_LIMITS, type ScreenMessage } from "@fdash-app/contracts";
import { expect, it } from "vitest";
import { ScreenSession } from "./screen-session.ts";
import { TableHands } from "./table-hands.ts";

const ROOM = { isNarrow: false, away: new Map() };

/** The keys and what they lead to are shared cases: packages/contracts/screens/user-interface/table-hands.json. */
function songs() {
  const said: ScreenMessage[] = [];
  const session = new ScreenSession(
    (message) => said.push({ ...message, n: said.length + 1 }),
    () => undefined,
  );
  const table = { type: "table", id: "0", label: "Songs", rowCount: 1 } as const;
  const columns = [{ key: "Title", title: "Title", editable: true as const }];
  const rows = [{ key: "a", cells: ["A"] }];
  session.update({
    version: 1,
    answers: 0,
    whole: true,
    elements: [
      { ...table, columns },
      { type: "screen", id: "root", children: ["0"] },
    ],
    rows: [{ table: "0", from: 0, rows }],
  });
  const around = () => ({ view: session.view, session, room: ROOM, input: "fine" as const });
  return { said, session, hands: new TableHands("0", around, () => undefined) };
}

const ENTER = { key: "Enter", ctrl: false, shift: false };

it("tells how many of the pasted lines it took", () => {
  const { said, session, hands } = songs();
  hands.paste(Array.from({ length: 2_001 }, (_, at) => `Song ${at}`).join("\n"));
  expect(said).toMatchObject([{ type: "paste" }]);
  expect(session.view.notices).toEqual([{ n: 1, kind: "pasteCut", taken: 2_000, lines: 2_001 }]);
});

it("keeps a text that is too long in its cell, with the reason, and sends nothing", () => {
  const { said, session, hands } = songs();
  hands.key(ENTER, 10);
  hands.type("x".repeat(SCREEN_LIMITS.label + 1));
  const problem = { kind: "long", limit: SCREEN_LIMITS.label };
  expect(hands.editor?.problem).toEqual(problem);
  hands.endEdit("enter");
  expect(said).toEqual([]);
  expect([...session.view.drafts.values()]).toMatchObject([{ problem }]);
});

it("tells what was typed into a table that went away", () => {
  const { session, hands } = songs();
  hands.key(ENTER, 10);
  hands.type("B");
  session.update({
    version: 2,
    answers: 0,
    elements: [{ type: "screen", id: "root", children: [] }],
    removed: ["0"],
  });
  hands.leave();
  expect(session.view.notices).toEqual([{ n: 1, kind: "notStored", label: "Title", text: "B" }]);
});

it("counts the keys that ask for the cursor, also where it stays, so the table shows it", () => {
  const { hands } = songs();
  const press = (key: string) => hands.key({ ...ENTER, key }, 10);
  for (const [times, key] of ["Home", "End", "ArrowUp", "ArrowDown", "PageUp", "PageDown"].entries()) {
    press(key);
    expect(hands.cursorAsked).toBe(times + 1);
  }
  hands.press(0, "Title", { ctrl: false, shift: false });
  expect(hands.cursorAsked).toBe(6);
});
