import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type FrameKey, type KeeperEvent, type KeeperState, keepFrames, NO_FRAMES } from "./frame-keeper.ts";

const key = (tabId: string, page = "text"): FrameKey => ({ tabId, page });
const run = (events: readonly KeeperEvent[], hidden = 2) =>
  events.reduce<KeeperState>((state, event) => keepFrames(state, event, { hidden }), NO_FRAMES);
const tabs = (shown: readonly FrameKey[], open: readonly FrameKey[] = shown): KeeperEvent => ({
  type: "tabs",
  shown,
  open,
});
const drawn = (state: KeeperState) =>
  state.frames.map(({ id, key: { tabId }, visible }) => `${id}:${tabId}${visible ? "" : " hidden"}`);

describe("the frames kept in a window", () => {
  const [a, b, c] = [key("a"), key("b"), key("c")];
  const all = [a, b, c];

  it("loads a page when its tab is first shown, not when it is only open", () => {
    expect(drawn(run([tabs([a], all)]))).toEqual(["1:a"]);
  });

  it("keeps the frame of a tab that goes behind another one, in its place", () => {
    expect(drawn(run([tabs([a], all), tabs([b], all), tabs([a], all)]))).toEqual(["1:a", "2:b hidden"]);
  });

  it("drops the hidden frame unused for longest above the limit, never a shown one", () => {
    const visits = [tabs([a], all), tabs([b], all), tabs([a], all), tabs([c], all)];
    expect(drawn(run(visits, 1))).toEqual(["1:a hidden", "3:c"]);
    expect(drawn(run([tabs(all)], 0))).toEqual(["1:a", "2:b", "3:c"]);
  });

  it("drops the frame of a closed tab, and makes a new one for another page in the same tab", () => {
    expect(drawn(run([tabs([a], all), tabs([b], [b])]))).toEqual(["2:b"]);
    expect(drawn(run([tabs([a]), tabs([key("a", "hex")])]))).toEqual(["2:a"]);
  });

  it("loads a page again in a new frame on Retry", () => {
    expect(drawn(run([tabs([a, b]), { type: "retry", tabId: "a" }]))).toEqual(["2:b", "3:a"]);
    const state = run([tabs([a])]);
    expect(keepFrames(state, { type: "retry", tabId: "z" }, { hidden: 1 })).toBe(state);
  });

  it("holds for any order of events: every shown page once, hidden ones within the limit, no reordering", async () => {
    const anyKey = fc.record({ tabId: fc.constantFrom("a", "b", "c", "d"), page: fc.constantFrom("x", "y") });
    const anyEvent = fc.oneof(
      fc
        .tuple(fc.array(anyKey, { maxLength: 3 }), fc.array(anyKey, { maxLength: 4 }))
        .map(([shown, others]) => tabs(shown, [...shown, ...others])),
      fc.constantFrom("a", "b").map((tabId): KeeperEvent => ({ type: "retry", tabId })),
    );
    const text = ({ tabId, page }: FrameKey) => `${tabId}/${page}`;
    await fc.assert(
      fc.property(fc.array(anyEvent, { maxLength: 20 }), fc.nat(3), (events, hidden) => {
        let state = NO_FRAMES;
        for (const event of events) {
          state = keepFrames(state, event, { hidden });
          const keys = state.frames.map((frame) => text(frame.key));
          expect(new Set(keys).size).toBe(keys.length);
          // Made one after another and never sorted: the ids only grow.
          const ids = state.frames.map((frame) => frame.id);
          expect(ids).toEqual([...ids].sort((x, y) => x - y));
          if (event.type !== "tabs") continue;
          const visible = state.frames.filter((frame) => frame.visible).map((frame) => text(frame.key));
          expect(new Set(visible)).toEqual(new Set(event.shown.map(text)));
          expect(state.frames.length - visible.length).toBeLessThanOrEqual(hidden);
        }
      }),
    );
  });
});
