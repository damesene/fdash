import { describe, expect, it } from "vitest";
import { utf8Length } from "../utf8-length.ts";
import { CHECKED_JSON_MAX_DEPTH } from "./checked-json.ts";
import { checkViewState, VIEW_STATE_MAX_BYTES } from "./view-state.ts";

describe("checkViewState", () => {
  it("takes any JSON", () => {
    for (const state of [null, 3, "x", [1, { a: null }], { page: 2, zoom: { kind: "width" } }]) {
      expect(checkViewState(state)).toEqual({ ok: true, state });
    }
  });

  it("refuses what is not JSON", () => {
    const holes = new Array(3);
    for (const state of [
      undefined,
      Number.NaN,
      () => 1,
      { at: undefined },
      3n,
      holes,
      new Map(),
      new Date(),
    ]) {
      expect(checkViewState(state).ok).toBe(false);
    }
  });

  it("copies the state, so a later change of the page's object does not reach it", () => {
    const state = JSON.parse('{"view":{"page":1},"__proto__":{"a":2}}') as { view: { page: number } };
    const checked = checkViewState(state);
    state.view.page = 2;
    expect(checked.ok && JSON.stringify(checked.state)).toBe('{"view":{"page":1},"__proto__":{"a":2}}');
  });

  it("refuses deep nesting and a cycle instead of failing on them", () => {
    const nested = (depth: number) => {
      let state: unknown = 1;
      for (let level = 0; level < depth; level += 1) state = level % 2 === 0 ? [state] : { in: state };
      return state;
    };
    expect(checkViewState(nested(CHECKED_JSON_MAX_DEPTH)).ok).toBe(true);
    expect(checkViewState(nested(CHECKED_JSON_MAX_DEPTH + 1)).ok).toBe(false);
    expect(checkViewState(nested(100_000)).ok).toBe(false);
    const cycle: Record<string, unknown> = {};
    cycle.all = [cycle, cycle];
    expect(checkViewState(cycle).ok).toBe(false);
  });

  it("looks at no more than fits into the size", () => {
    let read = 0;
    const list = Array.from({ length: 300_000 }, () => ({
      get at() {
        read += 1;
        return 1;
      },
    }));
    expect(checkViewState(list).ok).toBe(false);
    expect(read).toBeLessThan(VIEW_STATE_MAX_BYTES);
  });

  it("counts what the JSON text has, to the byte", () => {
    const state = { a: [1, -0.5, null, true, "ž\n\ud800"], 'b"': {}, c: [] as unknown[] };
    const room = VIEW_STATE_MAX_BYTES - utf8Length(JSON.stringify(state));
    // A comma and two quotes come with the filler.
    state.c.push("");
    const filler = "x".repeat(room - 2);
    expect(checkViewState({ ...state, c: [filler] }).ok).toBe(true);
    expect(checkViewState({ ...state, c: [`${filler}x`] }).ok).toBe(false);
  });

  it("counts the bytes of the JSON text, not its characters", () => {
    // Two quotes around the text.
    const fits = "x".repeat(VIEW_STATE_MAX_BYTES - 2);
    expect(checkViewState(fits).ok).toBe(true);
    expect(checkViewState(`${fits}x`).ok).toBe(false);
    expect(checkViewState("ž".repeat(VIEW_STATE_MAX_BYTES / 2)).ok).toBe(false);
  });
});
