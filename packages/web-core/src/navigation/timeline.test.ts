import { describe, expect, it } from "vitest";
import { encodeHistoryEntry } from "./history-entry.ts";
import {
  popped,
  pushBackEntry,
  recordNavigation,
  removeBackEntry,
  showFolder,
  startTimeline,
  type TimelineState,
} from "./timeline.ts";

const work = { rootId: "work", segments: [] };
const src = { rootId: "work", segments: ["src"] };
const toWork = { loadId: "load-1", tabId: "a", from: null, to: work };
const toSrc = { loadId: "load-1", tabId: "a", from: work, to: src };
const fresh = startTimeline({ address: "/files/", state: null }).state;

describe("the timeline's decisions", () => {
  it("marks the entry it starts on and keeps one written before a reload", () => {
    expect(startTimeline({ address: "/", state: null }).effects).toEqual([
      { kind: "replace", address: "/", entry: { index: 0 } },
    ]);
    const stored = encodeHistoryEntry({ index: 4, navigation: toSrc, shown: src });
    const reloaded = startTimeline({ address: "/files/work/src", state: stored });
    expect(reloaded.effects).toEqual([]);
    expect(reloaded.state.current).toBe(4);
    expect(reloaded.state.navigations.get(4)).toEqual(toSrc);
  });

  it("pushes an entry for a folder change and replaces the address for a switch", () => {
    const step = recordNavigation(fresh, toWork, work);
    expect(step.effects).toEqual([
      { kind: "push", address: "/files/work", entry: { index: 1, navigation: toWork, shown: work } },
    ]);
    expect(showFolder(step.state, work).effects).toEqual([]);
    expect(showFolder(step.state, null).effects).toEqual([
      { kind: "replace", address: "/files/", entry: { index: 1, navigation: toWork, shown: null } },
    ]);
  });

  it("undoes the changes between two entries newest first and redoes them oldest first", () => {
    let state: TimelineState = recordNavigation(fresh, toWork, work).state;
    state = recordNavigation(state, toSrc, src).state;
    const back = popped(state, { address: "/files/", state: encodeHistoryEntry({ index: 0 }) });
    expect(back.effects).toEqual([
      { kind: "undo", navigation: toSrc },
      { kind: "undo", navigation: toWork },
    ]);
    const forward = popped(back.state, {
      address: "/files/work/src",
      state: encodeHistoryEntry({ index: 2, navigation: toSrc }),
    });
    expect(forward.effects).toEqual([
      { kind: "redo", navigation: toWork },
      { kind: "redo", navigation: toSrc },
    ]);
  });

  it("uses the back entries above the entry Back lands on, newest first", () => {
    let state = recordNavigation(fresh, toWork, work).state;
    state = pushBackEntry(state, "s").state;
    state = pushBackEntry(state, "d").state;
    const step = popped(state, {
      address: "/files/work",
      state: encodeHistoryEntry({ index: 1, navigation: toWork }),
    });
    expect(step.effects).toEqual([
      { kind: "runBack", id: "d" },
      { kind: "runBack", id: "s" },
    ]);
    expect(step.state.backEntries).toEqual([]);
  });

  it("queues changes while a move it started is under way", () => {
    let state = pushBackEntry(recordNavigation(fresh, toWork, work).state, "s").state;
    const removal = removeBackEntry(state, "s");
    expect(removal.effects).toEqual([{ kind: "go", delta: -1 }]);
    state = recordNavigation(removal.state, toSrc, src).state;
    state = pushBackEntry(state, "t").state;
    state = removeBackEntry(state, "t").state;
    expect(state.queue).toEqual([{ kind: "navigate", navigation: toSrc, shown: src }]);
    const arrived = popped(state, {
      address: "/files/work",
      state: encodeHistoryEntry({ index: 1, navigation: toWork }),
    });
    expect(arrived.effects).toEqual([
      { kind: "push", address: "/files/work/src", entry: { index: 2, navigation: toSrc, shown: src } },
    ]);
  });
});
