import { USER_SETTINGS_DEFAULTS } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { editsInTurn } from "./edits-in-turn.ts";
import { patchToSend, type SettingsEdit, withPatch } from "./settings-sets.ts";
import type { StoredUserSettings } from "./stored-user-settings.ts";

const listOf = ({ settings }: StoredUserSettings) => settings.actionBar.browsing;
/** Puts `id` after what the list has then: made twice, it is there twice. */
const add =
  (id: string): SettingsEdit =>
  (latest) => ({ actionBar: { browsing: [...listOf(latest), id], selection: [] } });

function core() {
  let stored: StoredUserSettings = {
    revision: 1,
    settings: { ...USER_SETTINGS_DEFAULTS, actionBar: { browsing: [], selection: [] } },
    sets: { phone: {} },
  };
  return {
    list: () => listOf(stored),
    /** Sends an edit, which the core takes or not. */
    send: (turn: { edit: SettingsEdit; ended: (stored: boolean) => void }, isTaken: boolean) => {
      const patch = patchToSend(stored, "everywhere", turn.edit);
      if (isTaken) stored = withPatch(stored, "everywhere", patch);
      turn.ended(isTaken);
      return patch;
    },
  };
}

describe("edits in turn", () => {
  it("are each made once, in order", () => {
    const { list, send } = core();
    const turns = ["a", "b", "c"].map((id) => ({ id, make: add(id) }));
    const inTurn = editsInTurn("everywhere");
    const made = turns.map(({ make }) => inTurn(make));
    for (const turn of made) turn.started();
    for (const turn of made) send(turn, true);
    expect(list()).toEqual(["a", "b", "c"]);
  });

  it("are made first by the next one when they failed, however many", () => {
    const { list, send } = core();
    const inTurn = editsInTurn("everywhere");
    const [a, b, c] = [inTurn(add("a")), inTurn(add("b")), inTurn(add("c"))];
    for (const turn of [a, b, c]) turn.started();
    send(a, false);
    send(b, false);
    send(c, true);
    expect(list()).toEqual(["a", "b", "c"]);
  });

  it("are tried again with all that failed before them", () => {
    const { list, send } = core();
    const inTurn = editsInTurn("everywhere");
    const [a, b] = [inTurn(add("a")), inTurn(add("b"))];
    a.started();
    b.started();
    send(a, false);
    send(b, false);
    expect(list()).toEqual([]);
    b.started();
    const c = inTurn(add("c"));
    c.started();
    send(b, true);
    send(c, true);
    expect(list()).toEqual(["a", "b", "c"]);
  });

  it("leave one alone that had ended before the next was made", () => {
    const { list, send } = core();
    const inTurn = editsInTurn("everywhere");
    const a = inTurn(add("a"));
    a.started();
    send(a, false);
    const b = inTurn(add("b"));
    b.started();
    send(b, true);
    expect(list()).toEqual(["b"]);
  });

  it("hand over a reset as well", () => {
    const { send } = core();
    const inTurn = editsInTurn("everywhere");
    const reset = inTurn({ actionBar: null });
    const nothing = inTurn(() => ({}));
    reset.started();
    nothing.started();
    send(reset, false);
    expect(send(nothing, true)).toEqual({ actionBar: null });
  });
});
